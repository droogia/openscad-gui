// Outlines for the Rebuild tool (v005.0): the template cut by a plane, and what the cut
// shows as profile points — true corners, and roundings as rounded corners ([x, y, 'r2']).
//
//   outlineFrom   a flat face, a pocket or a free shape → a prism with its profile
//   regularFrom   an outline that is mostly a hexagon (5 – 8 equal sides) → a regular prism
//   turnedFrom    a round wall of a turned part → a revolved profile

import * as C from './curves.js';
import * as G from './geometry.js';
import { area, clipRight, pointInPolygon } from './polygon2d.js';
import { circleOf, fitLoop } from './fit.js';
import { add, cross, dot, inside, mul, planeAxes, sub } from './recognise.js';
import { basisFor, boxFrom, snapValue, straight, worldAxis } from './rebuild.js';

const DEG = Math.PI / 180;
const tidy = (v, d = 3) => +v.toFixed(d) + 0;
const turnOf = (a, b) => Math.atan2(a[0] * b[1] - a[1] * b[0], a[0] * b[0] + a[1] * b[1]);

// ---------------------------------------------------------------- cutting

/**
 * The template cut by the plane n·p = h, seen from n, in the axes u, v (u × v = n): closed
 * loops { pts: [[x, y]…], on: the surface under each side }, the material on the left
 * (outlines counter-clockwise, holes clockwise).
 */
export function section(R, h, [u, v, n]) {
  const up = R.V.map((p) => dot(p, n) > h), loops = [], seen = new Set();
  const cutAt = (a, b) => {
    const p = R.V[a], q = R.V[b], x = dot(p, n) - h, y = dot(q, n) - h, w = add(p, sub(q, p), x / (x - y || 1));
    return [dot(w, u), dot(w, v)];
  };
  for (let t0 = 0; t0 < R.T.length; t0++) {
    if (seen.has(t0)) continue;
    const s = R.T[t0].filter((i) => up[i]).length;
    if (s === 0 || s === 3) continue;
    const pts = [], on = [];
    let t = t0, ok = false;
    for (;;) {
      seen.add(t);
      const v3 = R.T[t], down = [0, 1, 2].find((k) => up[v3[k]] && !up[v3[(k + 1) % 3]]), rise = [0, 1, 2].find((k) => !up[v3[k]] && up[v3[(k + 1) % 3]]);
      pts.push(cutAt(v3[down], v3[(down + 1) % 3]));
      on.push(R.of[t]);
      t = R.near[t * 3 + rise];
      if (t === t0) { ok = true; break; }
      if (t < 0 || t === undefined || seen.has(t)) break;
    }
    if (!ok) continue; // open: a fault of the file there
    const keep = pts.map((p, i) => i).filter((i) => { const q = pts[(i + 1) % pts.length]; return Math.hypot(q[0] - pts[i][0], q[1] - pts[i][1]) > 1e-6; });
    if (keep.length >= 3) loops.push({ pts: keep.map((i) => pts[i]), on: keep.map((i) => on[i]) });
  }
  return loops;
}

/** The border of a flat face as loops, each side with the surface beyond it. */
function borders(R, s, [u, v]) {
  const own = new Set(s.tris), from = new Map(), loops = [];
  for (const t of s.tris) for (let k = 0; k < 3; k++) {
    const o = R.near[t * 3 + k];
    if (!own.has(o)) from.set(R.T[t][k], { to: R.T[t][(k + 1) % 3], on: o >= 0 ? R.of[o] : -1 });
  }
  while (from.size) {
    let a = from.keys().next().value;
    const pts = [], on = [];
    while (from.has(a)) { const e = from.get(a); from.delete(a); pts.push([dot(R.V[a], u), dot(R.V[a], v)]); on.push(e.on); a = e.to; }
    if (pts.length >= 3) loops.push({ pts, on });
  }
  return loops;
}

const reversed = (l) => ({ pts: [...l.pts].reverse(), on: [...l.on.slice(0, -1).reverse(), l.on[l.on.length - 1]] });

// ---------------------------------------------------------------- lines and arcs

/** Without the points that change nothing; an open line keeps its ends. */
const thin = (pts, tol, closed = true) => C.simplify(pts, tol, (i) => !closed && (i === 0 || i === pts.length - 1)).map((i) => pts[i]);

const lineOf = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y) || 1, n = [y / l, -x / l]; return { kind: 'line', n, d: n[0] * a[0] + n[1] * a[1], a, b }; };
const meet = (p, q) => { const D = p.n[0] * q.n[1] - p.n[1] * q.n[0]; return Math.abs(D) < 0.02 ? null : [(p.d * q.n[1] - q.d * p.n[1]) / D, (p.n[0] * q.d - q.n[0] * p.d) / D]; };
const arcOf = (c, r, pts) => {
  let span = 0;
  for (let i = 1; i < pts.length; i++) span += turnOf([pts[i - 1][0] - c[0], pts[i - 1][1] - c[1]], [pts[i][0] - c[0], pts[i][1] - c[1]]);
  return { kind: 'arc', c, r, from: Math.atan2(pts[0][1] - c[1], pts[0][0] - c[0]), span, a: pts[0], b: pts[pts.length - 1] };
};

/** Points of a curve nobody told anything about: its arcs, and lines between the corners left. */
function guess(all, tol) {
  const pts = thin(all, 1e-4, false); // (the triangles' diagonals leave points in the middle of a side)
  const n = pts.length - 1, out = [], dir = (i) => [pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]];
  const long = Array.from({ length: n }, (_, i) => Math.hypot(...dir(i)));
  const turns = Array.from({ length: Math.max(0, n - 1) }, (_, i) => turnOf(dir(i), dir(i + 1))); // at point i + 1
  let run = [pts[0]];
  const flush = () => { if (run.length > 1) { const s = thin(run, tol, false); for (let i = 1; i < s.length; i++) out.push(lineOf(s[i - 1], s[i])); } };
  for (let i = 0; i < n;) {
    // as far as it turns the same way, in small steps, on one circle
    let best = 0, C1 = null;
    for (let j = i + 1; j < n; j++) {
      const g = turns[j - 1];
      if (Math.abs(g) < 0.4 * DEG || Math.abs(g) > 26 * DEG || Math.sign(g) !== Math.sign(turns[i] ?? 0)) break;
      if (long[j] > 3 * long[j - 1] || long[j - 1] > 3 * long[j]) { if (j - i < 4 || long[j] > long[j - 1]) break; } // a side that ends in a rounding is not part of it
      if (j - i < 3) continue;
      const P = pts.slice(i, j + 2), q = circleOf(P);
      if (!q || q.r > 500 || q.off > tol) break;
      best = j + 1; C1 = q;
    }
    if (best) { flush(); out.push(arcOf(C1.c, C1.r, pts.slice(i, best + 1))); i = best; run = [pts[i]]; } else { i++; run.push(pts[i]); }
  }
  flush();
  return out;
}

/** A loop → lines and arcs, in order. The surfaces it crosses say what each side is. */
function elements(R, loop, h, [u, v, n]) {
  const N = loop.pts.length, tol = Math.max(0.01, 2 * R.tol);
  const kindOn = (i) => {
    const s = R.surfaces[loop.on[i]];
    if (s && s.kind === 'flat' && Math.abs(dot(s.n, n)) < 0.9995) return 'line';
    if (s && s.kind === 'round' && !s.sides && Math.abs(dot(s.axis, n)) > 0.9995) return 'arc';
    return 'free';
  };
  const key = (i) => { const k = kindOn(i); return k === 'free' ? 'free' : `${k}${loop.on[i]}`; };
  let start = loop.on.findIndex((_, i) => key(i) !== key((i + N - 1) % N));
  if (start < 0) start = 0;
  const out = [];
  for (let i = 0; i < N;) {
    const at = (start + i) % N, k = key(at);
    let j = i;
    while (j < N && key((start + j) % N) === k) j++;
    const pts = Array.from({ length: j - i + 1 }, (_, q) => loop.pts[(start + i + q) % N]), s = R.surfaces[loop.on[at]];
    if (k === 'free') out.push(...guess(pts, tol));
    else if (k.startsWith('line')) {
      const w = [dot(s.n, u), dot(s.n, v)], l = Math.hypot(...w), L = lineOf(pts[0], pts[pts.length - 1]);
      let m = [w[0] / l, w[1] / l], d = (s.d - h * dot(s.n, n)) / l;
      if (m[0] * L.n[0] + m[1] * L.n[1] < 0) { m = [-m[0], -m[1]]; d = -d; }
      out.push({ ...L, n: m, d });
    } else out.push(arcOf([dot(s.c, u), dot(s.c, v)], s.r, pts));
    i = j;
  }
  // sides in one line (two faces of the same plane) are one
  for (let i = 0; i < out.length && out.length > 3;) {
    const a = out[i], b = out[(i + 1) % out.length];
    if (a.kind === 'line' && b.kind === 'line' && Math.abs(turnOf(a.n, b.n)) < 0.3 * DEG && Math.abs(a.n[0] * b.b[0] + a.n[1] * b.b[1] - a.d) < tol) {
      out[i] = { ...a, b: b.b }; out.splice((i + 1) % out.length, 1);
      if (i >= out.length) i = out.length - 1;
    } else i++;
  }
  return out;
}

/** Does a line run into the circle of an arc without a corner? */
const touches = (L, A, loose = 0) => L.kind === 'line' && Math.abs(Math.abs(L.n[0] * A.c[0] + L.n[1] * A.c[1] - L.d) - A.r) < 0.02 + 0.005 * A.r + loose;

/** The odd short side many programs leave between an arc and the line it runs into goes with the arc. */
function mend(E) {
  // one arc read in two pieces, the shorter a hair off: the longer one goes on
  const along = (A, p) => Math.abs(Math.hypot(p[0] - A.c[0], p[1] - A.c[1]) - A.r) < 0.03;
  for (let i = 0; i < E.length && E.length > 2; i++) {
    const j = (i + 1) % E.length, A = E[i], B = E[j];
    if (A.kind !== 'arc' || B.kind !== 'arc' || Math.sign(A.span) !== Math.sign(B.span) || Math.abs(A.r - B.r) > 0.02 + 0.01 * Math.max(A.r, B.r)) continue;
    const [L, s] = A.r * Math.abs(A.span) >= B.r * Math.abs(B.span) ? [A, B] : [B, A], mid = s.from + s.span / 2;
    if (![s.a, s.b, [s.c[0] + s.r * Math.cos(mid), s.c[1] + s.r * Math.sin(mid)]].every((p) => along(L, p))) continue;
    const from = Math.atan2(A.a[1] - L.c[1], A.a[0] - L.c[0]);
    E[i] = { ...L, a: A.a, b: B.b, from, span: L.span + turnOf([Math.cos(from), Math.sin(from)], [0, 1].map((k) => A.b[k] - L.c[k])) * (L === B ? 1 : 0) + (L === A ? turnOf([0, 1].map((k) => A.b[k] - L.c[k]), [0, 1].map((k) => B.b[k] - L.c[k])) : 0) };
    E.splice(j, 1); i = -1;
  }
  for (let i = 0; i < E.length && E.length > 3; i++) {
    if (E[i].kind !== 'arc') continue;
    for (const d of [1, -1]) {
      const N = E.length, k = (i + d + N) % N, S = E[k], L = E[(i + 2 * d + N) % N], A = E[i];
      if (S.kind !== 'line' || L.kind !== 'line' || !touches(L, A) || Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]) > 0.35 * A.r) continue;
      if (Math.abs(turnOf(S.n, L.n)) > 14 * DEG) continue;
      const q = L.d - (L.n[0] * A.c[0] + L.n[1] * A.c[1]), foot = [A.c[0] + L.n[0] * q, A.c[1] + L.n[1] * q], at = Math.atan2(foot[1] - A.c[1], foot[0] - A.c[0]);
      const old = d > 0 ? A.from + A.span : A.from, more = Math.atan2(Math.sin(at - old), Math.cos(at - old));
      if (Math.abs(more) > 20 * DEG) continue;
      E[i] = d > 0 ? { ...A, span: A.span + more, b: foot } : { ...A, from: A.from + more, span: A.span - more, a: foot };
      E.splice(k, 1);
      if (k < i) i--;
    }
  }
  // a step of a few hundredths in a side is none
  for (let i = 0; i < E.length && E.length > 4; i++) {
    const N = E.length, S = E[i], a = E[(i + N - 1) % N], b = E[(i + 1) % N];
    if (S.kind !== 'line' || a.kind !== 'line' || b.kind !== 'line' || Math.hypot(S.b[0] - S.a[0], S.b[1] - S.a[1]) > 0.06 || Math.abs(turnOf(a.n, b.n)) > DEG) continue;
    const long = (l) => Math.hypot(l.b[0] - l.a[0], l.b[1] - l.a[1]);
    E[i] = { ...(long(a) > long(b) ? a : b), a: a.a, b: b.b };
    E.splice(0, N, ...E.filter((x) => x !== a && x !== b)); i = -1;
  }
  return E;
}

/**
 * Arcs with the centres and radii they get (`snap`, `snapR`), from and to where these meet:
 * an arc that runs smoothly into another ends on the line between the centres, one that runs
 * smoothly into a side at the foot of its centre on it. (`near`: how smoothly, an angle)
 */
function joined(E, snap, snapR, near) {
  const N = E.length, arcs = E.map((e) => (e.kind === 'arc' ? { c: e.c.map(snap), r: snapR(e.r) } : null));
  const on = (a, p) => { const x = p[0] - a.c[0], y = p[1] - a.c[1], l = Math.hypot(x, y) || 1; return [x / l, y / l]; };
  const at = (a, u) => [a.c[0] + u[0] * a.r, a.c[1] + u[1] * a.r];
  const ends = E.map(() => [null, null]); // directions from the centre
  const small = (g, r) => Math.abs(g) < near || (Math.abs(g) < 16 * DEG && Math.abs(g) * r < 0.35); // (a facet more or less)
  E.forEach((e, i) => {
    const j = (i + 1) % N, A = arcs[i], B = arcs[j], f = E[j], p = e.b;
    if (A && B) {
      let u = on(A, p), v = on(B, p);
      const x = B.c[0] - A.c[0], y = B.c[1] - A.c[1], l = Math.hypot(x, y);
      if (l > 1e-6) {
        const w = [x / l, y / l], k = Math.sign(u[0] * w[0] + u[1] * w[1]) || 1, q = Math.sign(v[0] * w[0] + v[1] * w[1]) || 1;
        if (small(turnOf(u, [k * w[0], k * w[1]]), A.r) && small(turnOf(v, [q * w[0], q * w[1]]), B.r)) { u = [k * w[0], k * w[1]]; v = [q * w[0], q * w[1]]; }
      }
      const a = at(A, u), b = at(B, v), m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      ends[i][1] = on(A, m); ends[j][0] = on(B, m); ends[j].meets = m;
    }
    for (const [a, k, line, q] of [[A, i, f, 1], [B, j, e, 0]]) {
      if (!a || line.kind !== 'line') continue;
      const u = on(a, p), s = Math.sign(u[0] * line.n[0] + u[1] * line.n[1]) || 1, w = [s * line.n[0], s * line.n[1]];
      if (small(turnOf(u, w), a.r)) { ends[k][q] = w; continue; }
      // a corner: where the circle goes through the side
      const h = snap(line.d) - (line.n[0] * a.c[0] + line.n[1] * a.c[1]), g = a.r * a.r - h * h;
      if (g <= 0 || Math.max(...line.n.map(Math.abs)) < 0.99999) continue;
      const m = [1, -1].map((z) => [a.c[0] + line.n[0] * h - line.n[1] * z * Math.sqrt(g), a.c[1] + line.n[1] * h + line.n[0] * z * Math.sqrt(g)]).sort((x, y) => Math.hypot(x[0] - p[0], x[1] - p[1]) - Math.hypot(y[0] - p[0], y[1] - p[1]))[0];
      if (Math.hypot(m[0] - p[0], m[1] - p[1]) < 0.15) { ends[k][q] = on(a, m); ends[k].corner = { ...ends[k].corner, [q]: m }; }
    }
  });
  return E.map((e, i) => {
    if (!arcs[i]) return e;
    const { c, r } = arcs[i], u = ends[i][0] || on(arcs[i], e.a), v = ends[i][1] || on(arcs[i], e.b), from = Math.atan2(u[1], u[0]);
    let span = Math.atan2(v[1], v[0]) - from;
    while (span - e.span > Math.PI) span -= 2 * Math.PI;
    while (e.span - span > Math.PI) span += 2 * Math.PI;
    return { ...e, at: c, rr: r, from, span, meets: ends[i].meets || null, corner: ends[i].corner || {} };
  });
}

/** Lines and arcs → profile points [x, y, kind?]. `snap`: a coordinate, `snapR`: a radius. */
/** (`loose`: how far apart lines and arcs fitted one by one can be where they meet) */
function points(E0, snap, snapR, loose = 0) {
  const E1 = loose ? E0 : mend([...E0]);
  const N = E1.length, out = [], put = (p, r) => out.push(r ? [p[0], p[1], `r${r}`] : [p[0], p[1]]);
  if (N === 1 && E1[0].kind === 'arc') { // a whole circle: four rounded corners
    const { c, r } = E1[0], q = snapR(r), [x, y] = c.map(snap);
    return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [tidy(x + i * q), tidy(y + j * q), `r${q}`]);
  }
  const E = joined(E1, snap, snapR, (loose ? 12 : 8) * DEG);
  const tangent = (A, L, end) => { // the arc runs into the line without a corner
    if (!touches(L, A, loose * 3)) return false; // (the whole is checked afterwards)
    const a = A.from + (end ? A.span : 0), s = Math.sign(A.span), d = [-Math.sin(a) * s, Math.cos(a) * s];
    return Math.abs(d[0] * L.n[0] + d[1] * L.n[1]) < Math.sin((loose ? 25 : 8) * DEG);
  };
  for (let i = 0; i < N; i++) {
    const e = E[i], before = E[(i + N - 1) % N], after = E[(i + 1) % N];
    if (e.kind === 'arc') {
      const t0 = tangent(e, before, false), t1 = tangent(e, after, true), P = t0 && t1 && Math.abs(e.span) < 125 * DEG && meet(before, after);
      if (P) { put(P.map(snap), snapR(e.r)); continue; }
      if (e.meets) { put(e.meets.map((x) => tidy(x))); } else if (!t0) put(e.corner[0] ? e.corner[0].map((x) => tidy(x)) : [e.a[0], e.a[1]].map(snap));
      const m = Math.max(1, Math.ceil(Math.abs(e.span) / (100 * DEG))), half = e.span / m / 2, r = e.rr, c = e.at;
      for (let k = 0; k < m; k++) { const a = e.from + half * (2 * k + 1), l = r / Math.cos(half); put([c[0] + l * Math.cos(a), c[1] + l * Math.sin(a)].map((x) => tidy(x)), r); }
      if (!t1 && after.kind !== 'arc') put(e.corner[1] ? e.corner[1].map((x) => tidy(x)) : [e.b[0], e.b[1]].map(snap));
    } else if (after.kind === 'line') {
      const P = meet(e, after);
      put((P && Math.hypot(P[0] - e.b[0], P[1] - e.b[1]) < 0.3 + 6 * loose ? P : e.b).map(snap));
    }
  }
  // no point twice, no plain point in the middle of a side
  for (let i = 0; i < out.length && out.length > 3;) {
    const a = out[(i + out.length - 1) % out.length], p = out[i], b = out[(i + 1) % out.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), off = l ? Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l : 0;
    const along = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]);
    if (!p[2] && (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-3 || (off < 0.004 && along > 0))) out.splice(i, 1); else i++;
  }
  // two rounded corners get half of the side between them each: a point where the larger one
  // ends gives it all it needs
  const needs = out.map((p, i) => {
    if (!p[2]) return 0;
    const a = out[(i + out.length - 1) % out.length], b = out[(i + 1) % out.length], g = Math.abs(turnOf([p[0] - a[0], p[1] - a[1]], [b[0] - p[0], b[1] - p[1]]));
    return +p[2].slice(1) * Math.tan(g / 2);
  });
  for (let i = out.length - 1; i >= 0; i--) {
    const j = (i + 1) % out.length, a = out[i], b = out[j], l = Math.hypot(b[0] - a[0], b[1] - a[1]), s = needs[i], t = needs[j];
    if (!s || !t || Math.max(s, t) <= l / 2 + 0.003 || s + t > l + 0.02) continue;
    const k = (s >= t ? s : l - t) / l;
    out.splice(i + 1, 0, [0, 1].map((q) => tidy(a[q] + (b[q] - a[q]) * k)));
  }
  return out;
}

/** Radii no larger than their sides allow (rounded numbers can miss it by a hair). */
function fit(pts) {
  if (!pts.some((p) => p[2])) return pts;
  for (const x of C.bake(pts).reduced) pts[x.i][2] = `r${Math.floor(x.used * 1000) / 1000}`;
  return pts.map((p) => (p[2] === 'r0' ? [p[0], p[1]] : p));
}

/** Points from their own corner, beginning at the lowest, the left one: equal outlines have equal points. */
function zeroed(l, zero) {
  const q = l.map((p) => [tidy(p[0] - zero[0]), tidy(p[1] - zero[1]), ...(p[2] ? [p[2]] : [])]);
  const i = q.reduce((a, x, j) => (x[1] < q[a][1] - 1e-6 || (x[1] < q[a][1] + 1e-6 && x[0] < q[a][0]) ? j : a), 0);
  return [...q.slice(i), ...q.slice(0, i)];
}

export const bakeAll = (pts) => (pts.some((p) => p[2]) ? C.bake(pts).points : pts.map((p) => [p[0], p[1]]));

/** How far the corners of a loop are from another one, at most. */
const apart = (P, Q) => P.reduce((m, p) => {
  let d = Infinity;
  for (let i = 0; i < Q.length; i++) {
    const a = Q[i], b = Q[(i + 1) % Q.length], x = b[0] - a[0], y = b[1] - a[1], k = Math.max(0, Math.min(1, ((p[0] - a[0]) * x + (p[1] - a[1]) * y) / (x * x + y * y || 1)));
    d = Math.min(d, Math.hypot(p[0] - a[0] - k * x, p[1] - a[1] - k * y));
  }
  return Math.max(m, d);
}, 0);

/**
 * A loop as profile points. First as its surfaces say it (exact files); when that takes
 * many points, as the lines and arcs it is meant to be, within `smooth`; else the polygon.
 */
function toPoints(R, loop, h, axes, step, smooth) {
  const near = Math.max(0.004, 3 * R.tol), snap = (v) => snapValue(v, step, near), snapR = (r) => snapValue(r, step, Math.max(0.02, near));
  const E = elements(R, loop, h, axes), pts = fit(points(E, snap, snapR)), whole = Math.abs(area(loop.pts));
  const good = pts.length >= 3 && Math.abs(Math.abs(area(bakeAll(pts))) - whole) < 0.02 * whole + 0.05 && apart(loop.pts, bakeAll(pts)) < 0.03 + 0.01 * Math.sqrt(whole);
  const exact = good && { E, pts };
  if (smooth && (!good || pts.length > 6)) {
    const t = trace(loop.pts, step, near, smooth);
    if (t && (!good || t.pts.length < pts.length)) return t;
  }
  return exact || { E, pts: thin(loop.pts, Math.max(0.01, 2 * R.tol)).map((p) => p.map(snap)) };
}

/** A polygon read as lines and arcs: { E, pts, off, traced } or null when they are not near it. */
function trace(P, step, near, smooth, even = true, known = []) {
  const f = fitLoop(P, smooth);
  if (f) {
    // circles told by the surfaces themselves are better than those read from the polygon
    if (f.parts && known.length) for (const a of f.parts) {
      if (a.kind !== 'arc') continue;
      const m = a.from + a.span / 2, on = [a.a, a.b, [a.c[0] + a.r * Math.cos(m), a.c[1] + a.r * Math.sin(m)]], off = (k) => Math.max(...on.map((p) => Math.abs(Math.hypot(p[0] - k.c[0], p[1] - k.c[1]) - k.r)));
      const k = known.filter((x) => off(x) < 0.1).sort((x, y) => off(x) - off(y))[0];
      if (k) { a.c = [...k.c]; a.r = k.r; a.even = true; }
    }
    // roundings that differ by a hair are meant to be alike
    if (f.parts && even) for (const a of f.parts) if (a.kind === 'arc' && !a.even) { const same = f.parts.filter((b) => b.kind === 'arc' && !b.even && Math.abs(b.r - a.r) < Math.max(0.15 * a.r, 2 * smooth)), r = same.reduce((q, b) => q + b.r, 0) / same.length; for (const b of same) { b.r = r; b.even = true; } }
    const F = f.circle ? [{ kind: 'arc', c: f.circle.c, r: f.circle.r, from: 0, span: 2 * Math.PI, a: P[0], b: P[0] }] : f.parts;
    const s1 = (v) => snapValue(v, step, Math.max(near, smooth)), q = f.circle || F.length > 1 ? fit(points(F, s1, s1, f.circle ? 0 : 2 * smooth)) : [];
    const off = q.length >= 3 ? apart(P, bakeAll(q)) : Infinity;
    if (off <= (f.circle ? 0.2 : 2.5 * smooth + 0.03)) return { E: F, pts: q, off, traced: true };
    if (f.parts && even) return trace(P, step, near, smooth, false, known); // they were not
  }
  return null;
}

/** For polygons that come from elsewhere: as lines and arcs (null: not possible); thinned; from a corner. */
export const traced = (P, step, smooth, known) => trace(P, step, Math.max(0.004, smooth), smooth, true, known)?.pts || null;
export const thinned = (P, tol) => thin(P, tol);
export const fromCorner = (l, zero) => zeroed(l, zero);

/** A point well inside a polygon: the middle of its largest triangle. */
function within(pts) {
  let best = pts[0], most = -1;
  for (const T of G.triangulate(pts)) {
    const P = T.map((i) => pts[i]), a = Math.abs(area(P));
    if (a > most) { most = a; best = [0, 1].map((k) => (P[0][k] + P[1][k] + P[2][k]) / 3); }
  }
  return best;
}

// ---------------------------------------------------------------- a flat face → an outline

/** Of the loops around `q`, the nearest; with what is directly inside it. */
function around(loops, q) {
  const has = loops.filter((l) => pointInPolygon(q, l.pts)).sort((a, b) => Math.abs(area(a.pts)) - Math.abs(area(b.pts)))[0];
  return has && { out: has, in: loops.filter((l) => l !== has && Math.sign(area(l.pts)) !== Math.sign(area(has.pts)) && pointInPolygon(l.pts[0], has.pts)) };
}

/**
 * A prism with the outline of a flat face: cut just under the face (just over the floor of
 * a pocket), so that it goes on under what stands on it. `level`: cut there instead (a
 * place along the direction it is extruded). `holes`: 'none', 'free' (all but the round
 * ones, better made as cylinders) or 'all'.
 */
export function outlineFrom(R, faces, cut, step = 0.1, { level = null, holes = 'free', smooth = 0.05 } = {}) {
  const F = faces[0], box = boxFrom(R, [F, ...faces.slice(1).filter((s) => Math.abs(dot(s.n, F.n)) > 0.999)], cut, step);
  if (!box) return null;
  const n = straight(F.n), w = worldAxis(n), Z = w >= 0 ? [0, 1, 2].map((k) => (k === w ? 1 : 0)) : n, X = basisFor(Z), axes = [X[0], X[1], Z];
  const k = w >= 0 ? w : 2, lo = box.lo[k], hi = box.hi[k], side = dot(F.n, Z) > 0 ? 1 : -1, z = F.d * side;
  // past the roundings (and small chamfers) along its border
  let past = 0.05;
  F.edges.forEach((g, i) => {
    const s = R.surfaces[i];
    if (!F.near.has(i) || s.kind !== 'round' || Math.abs(dot(s.axis, n)) > 0.1) return;
    const c = dot(s.c, Z);
    past = Math.max(past, Math.abs(c - z) + 0.02);
  });
  const into = (cut ? 1 : -1) * side, room = Math.abs(cut ? hi - lo : hi - lo);
  const h = level ?? z + into * Math.min(past, room * 0.5);
  const big = F.tris.reduce((a, t) => (R.A[t] > R.A[a] ? t : a), F.tris[0]);
  const m = mul(add(add(R.V[R.T[big][0]], R.V[R.T[big][1]]), R.V[R.T[big][2]]), 1 / 3), q = [dot(m, X[0]), dot(m, X[1])];
  let loops = section(R, h, axes);
  if (cut) loops = loops.map(reversed); // the outline of the space, not of the material
  let got = around(loops, q);
  // the face's own border: for a pocket open at a side, and for a face that is a small part
  // of what the cut goes through (the lip of a larger part)
  if (level !== null) { if (!got || area(got.out.pts) < 0) return null; } else {
    const own = borders(R, F, axes).sort((a, b) => Math.abs(area(b.pts)) - Math.abs(area(a.pts)))[0];
    const none = !got || area(got.out.pts) < 0;
    if (!own && none) return null;
    if (none || (!cut && own && Math.abs(area(own.pts)) < 0.6 * area(got.out.pts))) got = { out: area(own.pts) < 0 ? reversed(own) : own, in: [] };
  }
  const main = toPoints(R, got.out, h, axes, step, smooth), notes = box.notes.filter((t) => t.includes('longer'));
  // holes: only those that go all the way through what is made
  const at = (p, d) => add(add(mul(X[0], p[0]), X[1], p[1]), Z, d);
  const found = got.in.map((l) => {
    const e = Math.min(0.05, (hi - lo) / 10), N = l.pts.length, few = Math.max(1, Math.floor(N / 10));
    // empty all the way down, in the middle and all along its border (the space is on the right)
    const probe = [within(l.pts), ...l.pts.flatMap((a, i) => { if (i % few) return []; const L = lineOf(a, l.pts[(i + 1) % N]); return [[0, 1].map((k) => (L.a[k] + L.b[k]) / 2 + L.n[k] * 0.08)]; })];
    const through = cut || !probe.some((p) => Array.from({ length: 9 }, (_, i) => lo + e + ((hi - lo - 2 * e) * i) / 8).some((d) => inside(R, at(p, d))));
    const t = toPoints(R, l, h, axes, step, smooth);
    return { through, round: t.E.length === 1 && t.E[0].kind === 'arc', pts: t.pts };
  }).filter((x) => x.through);
  const used = holes === 'none' ? [] : found.filter((x) => holes === 'all' || !x.round);
  const left = got.in.length - used.length;
  if (left) notes.push(`${left} hole${left > 1 ? 's' : ''} left out: click ${left > 1 ? 'them' : 'it'} to cut ${left > 1 ? 'them' : 'it'}`);
  // zero-based: the outline's own corner is the origin
  const zero = [0, 1].map((j) => tidy(Math.min(...bakeAll(main.pts).map((p) => p[j]))));
  const move = (l) => zeroed(l, zero);
  const pts = move(main.pts), flat = bakeAll(pts), size = [0, 1].map((j) => tidy(Math.max(...flat.map((p) => p[j]))));
  if (size.some((v) => v < 0.05) || hi - lo < 0.02 || pts.length < 3) return null; // a speck
  const raw = [0, 1].map((j) => { const v = got.out.pts.map((p) => p[j]); return Math.max(...v) - Math.min(...v); });
  return {
    shape: 'prism', cut, X, zero, lo, hi, h: tidy(hi - lo), level: tidy(h), points: pts, holes: used.map((x) => move(x.pts)), holesFound: found.length, elements: main.E, notes,
    numbers: [{ label: 'Width', measured: raw[0], value: size[0] }, { label: 'Depth', measured: raw[1], value: size[1] },
      { label: cut ? 'Deep' : 'Height', measured: box.numbers[k].measured, value: box.numbers[k].value }, { label: 'Points', measured: pts.length, value: pts.length }],
  };
}

/** The directions the wall of a hole can run along: square to the flat faces it ends at. */
function alongs(R, s) {
  const n = s.kind === 'flat' ? s.n : null, out = [];
  const put = (d, w) => { const a = straight(d), o = out.find((x) => Math.abs(dot(x.a, a)) > 0.9995); if (o) o.w += w; else out.push({ a, w }); };
  if (s.kind === 'round') put(s.axis, 1e9);
  const seen = new Set([s]), todo = [s];
  while (todo.length && seen.size < 60) { // (over the slices and pieces the wall may be in)
    const q = todo.shift();
    for (const i of q.edges.keys()) {
      const o = R.surfaces[i];
      if (o.kind === 'flat' && (!n || Math.abs(dot(o.n, n)) < 0.02)) put(o.n, o.area);
      if (!seen.has(o) && o.area < 20 * s.area + 1 && q.near.has(i)) { seen.add(o); todo.push(o); }
    }
  }
  return out.sort((a, b) => b.w - a.w).slice(0, 3).map((x) => x.a);
}

const holesOf = new WeakMap(); // R → Map(surface → what holeAt found)

/** The hole whose wall was clicked at p: { loop, on: its surfaces, axes, lo, hi, k }; null: not one. */
export function holeAt(R, s, p) {
  let known = holesOf.get(R);
  if (!known) { known = new Map(); holesOf.set(R, known); }
  if (known.has(s)) return known.get(s);
  let got = null;
  for (const a of alongs(R, s)) {
    const w = worldAxis(a), Z = w >= 0 ? [0, 1, 2].map((k) => (k === w ? 1 : 0)) : a, X = basisFor(Z), axes = [X[0], X[1], Z], q = [dot(p, X[0]), dot(p, X[1])];
    let best = null, near = 0.1 + 3 * R.tol;
    for (const l of section(R, dot(p, Z) + 1e-5, axes)) {
      if (area(l.pts) > 0) continue; // material inside it: an outside wall
      const d = apart([q], l.pts);
      if (d < near) { near = d; best = l; }
    }
    if (!best) continue;
    // from where to where: the ends most of its wall has
    const ends = [new Map(), new Map()], on = new Set(best.on);
    best.pts.forEach((c, i) => {
      const b = best.pts[(i + 1) % best.pts.length], l = Math.hypot(b[0] - c[0], b[1] - c[1]), o = R.surfaces[best.on[i]];
      if (!o.reach || o.reach.a !== Z.join()) { let lo = Infinity, hi = -Infinity; for (const t of o.tris) for (const v of R.T[t]) { const h = dot(R.V[v], Z); lo = Math.min(lo, h); hi = Math.max(hi, h); } o.reach = { a: Z.join(), lo, hi }; }
      [o.reach.lo, o.reach.hi].forEach((h, j) => { const k = h.toFixed(2); ends[j].set(k, (ends[j].get(k) || 0) + l); });
    });
    const most = (m) => +[...m].reduce((x, y) => (y[1] > x[1] ? y : x))[0];
    got = { loop: reversed(best), on: [...on].map((i) => R.surfaces[i]), X, axes, w, lo: most(ends[0]), hi: most(ends[1]), h: dot(p, Z) };
    break;
  }
  for (const x of got ? got.on : [s]) known.set(x, got);
  return got;
}

/** A point in the middle of a hole. */
export const middleOf = (H) => { const m = within(H.loop.pts); return add(add(mul(H.X[0], m[0]), H.X[1], m[1]), H.X[2], (H.lo + H.hi) / 2); };

/** What makes that hole: a cylinder, a (rounded) cube, or a prism with its outline (`free`: always that). */
export function holeFrom(R, H, step = 0.1, { smooth = 0.05, free = false } = {}) {
  const { X, axes, w } = H, Z = X[2], t = toPoints(R, H.loop, H.h, axes, step, smooth), notes = [];
  const lo0 = w >= 0 ? snapValue(H.lo, step) : H.lo, hi0 = w >= 0 ? snapValue(H.hi, step) : H.lo + snapValue(H.hi - H.lo, step);
  const mid = within(H.loop.pts), at = (d) => add(add(mul(X[0], mid[0]), X[1], mid[1]), Z, d);
  const open = [!inside(R, at(H.lo - 0.05)), !inside(R, at(H.hi + 0.05))], lo = lo0 - (open[0] ? 1 : 0), hi = hi0 + (open[1] ? 1 : 0);
  if (open[0] || open[1]) notes.push(`1 mm longer ${open[0] && open[1] ? 'at each end' : 'at the open end'}, for a clean cut`);
  if (t.traced) notes.push(`a traced outline: read as ${t.E.length === 1 ? 'a circle' : 'lines and arcs'}, at most ${Math.max(0.01, t.off).toFixed(2)} mm off`);
  const deep = { label: 'Depth', measured: H.hi - H.lo, value: tidy(hi0 - lo0) }, B = bakeAll(t.pts);
  const low = [0, 1].map((j) => tidy(Math.min(...B.map((q) => q[j])))), top = [0, 1].map((j) => tidy(Math.max(...B.map((q) => q[j])))), P = H.loop.pts;
  const raw = [0, 1].map((j) => Math.max(...P.map((q) => q[j])) - Math.min(...P.map((q) => q[j])));
  if (!free && t.E.length === 1 && t.E[0].kind === 'arc') {
    const e = t.E[0], near = Math.max(0.02, smooth), d = snapValue(2 * e.r, step, near), c = e.c.map((v) => snapValue(v, step, near));
    const place = add(add(mul(X[0], c[0]), X[1], c[1]), Z, (lo + hi) / 2), numbers = [{ label: 'Ø', measured: 2 * e.r, value: d }, deep];
    if (w >= 0) 'XYZ'.split('').forEach((a, k) => { if (k !== w) numbers.push({ label: a, measured: dot(add(mul(X[0], e.c[0]), X[1], e.c[1]), [0, 1, 2].map((q) => (q === k ? 1 : 0))), value: tidy(place[k]) }); });
    return { shape: 'cylinder', cut: true, axis: Z, at: place, d, h: tidy(hi - lo), rounding: null, sides: 0, turn: 0, notes, numbers, lo, hi };
  }
  const o = { points: t.pts }, radii = [...new Set(t.pts.map((q) => q[2] || ''))];
  const square = t.pts.length === 4 && isRectangle(o) && t.pts.every((q, i) => { const b = t.pts[(i + 1) % 4]; return Math.abs(b[0] - q[0]) < 1e-3 || Math.abs(b[1] - q[1]) < 1e-3; });
  if (!free && square && w >= 0 && radii.length === 1) {
    const a = add(add(mul(X[0], low[0]), X[1], low[1]), Z, lo), b = add(add(mul(X[0], top[0]), X[1], top[1]), Z, hi), L = a.map((v, k) => tidy(Math.min(v, b[k]))), G2 = a.map((v, k) => tidy(Math.max(v, b[k])));
    const r = radii[0] ? +radii[0].slice(1) : 0, edges = [];
    if (r) for (const i of [-1, 1]) for (const j of [-1, 1]) { const e = [0, 0, 0]; e[(w + 1) % 3] = i; e[(w + 2) % 3] = j; edges.push(e); }
    const size = [0, 1, 2].map((k) => { const j = [0, 1].find((q) => Math.abs(X[q][k]) > 0.5); return j === undefined ? deep : { measured: raw[j], value: tidy(top[j] - low[j]) }; });
    return { shape: 'cube', cut: true, along: w, ax: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], lo: L, hi: G2, rounding: r ? { r, edges, other: [] } : null, notes, numbers: size.map((x, k) => ({ ...x, label: 'XYZ'[k] })) };
  }
  return { shape: 'prism', cut: true, X, zero: low, lo, hi, h: tidy(hi - lo), level: tidy(H.h), points: zeroed(t.pts, low), holes: [], holesFound: 0, elements: t.E, notes,
    numbers: [{ label: 'Width', measured: raw[0], value: tidy(top[0] - low[0]) }, { label: 'Depth', measured: raw[1], value: tidy(top[1] - low[1]) }, { ...deep, label: 'Deep' }, { label: 'Points', measured: t.pts.length, value: t.pts.length }] };
}

/** A plain rectangle (its corners may be rounded): a cube says it better. */
export const isRectangle = (o) => o.points.length === 4 && o.points.every((p, i) => { const a = o.points[(i + 3) % 4], b = o.points[(i + 1) % 4]; return Math.abs((p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1])) < 0.02 * Math.hypot(b[0] - a[0], b[1] - a[1]); });

// ---------------------------------------------------------------- mostly a hexagon

/** The regular prism most of an outline follows: { sides, … } as cylinderFrom() gives, or null. */
export function regularFrom(o, step = 0.1) {
  const L = o.elements.filter((e) => e.kind === 'line').map((e) => ({ ...e, l: Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) }));
  const total = o.elements.reduce((s, e) => s + (e.kind === 'line' ? Math.hypot(e.b[0] - e.a[0], e.b[1] - e.a[1]) : Math.abs(e.span) * e.r), 0);
  let best = null;
  for (let sides = 5; sides <= 8; sides++) {
    const f = 360 / sides;
    for (const s of L) {
      // of the sides that look one way, those of the longest line (a slot across it has parallel ones)
      const ways = new Map();
      for (const e of L) {
        const g = ((turnOf(s.n, e.n) / DEG) % f + f) % f;
        if (Math.min(g, f - g) >= 1) continue;
        const w = ((Math.round(turnOf(s.n, e.n) / DEG / f) % sides) + sides) % sides, lines = ways.get(w) || [];
        const same = lines.find((x) => Math.abs(x[0].d - e.d) < 0.04);
        if (same) same.push(e); else lines.push([e]);
        ways.set(w, lines);
      }
      const sumOf = (x) => x.reduce((q, e) => q + e.l, 0);
      const mine = [...ways.values()].flatMap((lines) => lines.reduce((a, x) => (sumOf(x) > sumOf(a) ? x : a)));
      const sum = mine.reduce((q, e) => q + e.l, 0);
      if (ways.size < sides || sum < 0.6 * total) continue;
      // the centre and the distance of the sides: n·c + a = d, for each
      const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
      for (const e of mine) { const r = [e.n[0], e.n[1], 1]; for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) A[i][j] += r[i] * r[j]; b[i] += r[i] * e.d; } }
      const det = (m) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
      const D = det(A), c = [0, 1, 2].map((q) => det(A.map((r, i) => r.map((x, j) => (j === q ? b[i] : x)))) / D);
      if (!(c[2] > 0) || mine.some((e) => Math.abs(e.n[0] * c[0] + e.n[1] * c[1] + c[2] - e.d) > 0.04)) continue;
      if (!best || sum > best.sum) best = { sides, sum, c, turn: Math.atan2(s.n[1], s.n[0]) / DEG + f / 2, share: sum / total };
    }
  }
  if (!best) return null;
  const snap = (v) => snapValue(v, step), f = 360 / best.sides, flats = snap(2 * best.c[2]), k = Math.cos(Math.PI / best.sides), Z = o.X[2];
  let turn = tidy(((best.turn % f) + f) % f, 2);
  if (Math.abs(turn - f) < 0.05) turn = 0;
  return {
    shape: 'cylinder', cut: o.cut, axis: Z, at: add(add(mul(o.X[0], snap(best.c[0])), o.X[1], snap(best.c[1])), Z, (o.lo + o.hi) / 2), d: tidy(flats / k), flats, h: o.h, rounding: null, sides: best.sides, turn,
    lo: o.lo, hi: o.hi, numbers: [{ label: 'Across flats', measured: 2 * best.c[2], value: flats }, o.numbers[2]],
    notes: [...o.notes.filter((t) => t.includes('longer')), ...(best.share < 0.97 ? ['only its regular part: the outline has more corners'] : [])],
  };
}

// ---------------------------------------------------------------- a turned part

/** A revolved profile from a round wall, when the part is (mostly) the same all round; or null. */
export function turnedFrom(R, s, step = 0.1) {
  if (s.kind !== 'round' || !s.full || s.sides) return null;
  const [u, v] = planeAxes(s.axis), one = (a) => {
    const e = add(mul(u, Math.cos(a)), v, Math.sin(a)), n = cross(e, s.axis), x0 = dot(s.c, e);
    const loops = section(R, dot(s.c, n), [e, s.axis, n]).map((l) => l.pts.map((p) => [p[0] - x0, p[1]]));
    const q = [s.r + (s.hole ? 0.05 : -0.05), (s.lo + s.hi) / 2 + (s.hi - s.lo) * 0.013];
    const o = loops.filter((l) => area(l) > 0 && pointInPolygon(q, l)).sort((a1, b) => area(a1) - area(b))[0];
    if (!o) return null;
    const half = o.some((p) => p[0] < -1e-6) ? clipRight(o) : o;
    return half && half.length >= 3 ? { pts: half, A: Math.abs(area(half)) } : null;
  };
  // through the corners of its facets, where the radii are the true ones
  const f = (2 * Math.PI) / s.steps, cuts = [0, 0.13, 0.29, 0.41, 0.61, 0.77, 0.9].map((t) => one(s.first + Math.round(t * s.steps) * f + 1e-7)).filter(Boolean);
  const alike = (c) => cuts.filter((x) => Math.abs(x.A - c.A) < 0.015 * c.A).length;
  const best = cuts.reduce((a, c) => (!a || alike(c) > alike(a) ? c : a), null);
  if (!best || alike(best) < 5) return null;
  let loop = best.pts;
  if (area(loop) < 0) loop = [...loop].reverse();
  loop = loop.filter((p, i) => { const a = loop[(i + loop.length - 1) % loop.length]; return Math.hypot(p[0] - a[0], p[1] - a[1]) > 1e-5; });
  const near = Math.max(0.01, 3 * R.tol), snap = (x) => snapValue(x, step, near), snapR = (r) => snapValue(r, step, Math.max(0.02, near));
  // start at a sharp corner
  const N = loop.length, sharp = loop.findIndex((p, i) => { const a = loop[(i + N - 1) % N], b = loop[(i + 1) % N]; return Math.abs(turnOf([p[0] - a[0], p[1] - a[1]], [b[0] - p[0], b[1] - p[1]])) > 40 * DEG; });
  const L = [...loop.slice(Math.max(0, sharp)), ...loop.slice(0, Math.max(0, sharp))];
  let pts = fit(points(guess([...L, L[0]], Math.max(0.01, 2 * R.tol)), snap, snapR));
  if (pts.length < 3 || Math.abs(Math.abs(area(bakeAll(pts))) - best.A) > 0.02 * best.A) pts = thin(L, 0.01).map((p) => p.map(snap));
  pts = pts.map((p) => [Math.max(0, p[0]), p[1], ...(p[2] ? [p[2]] : [])]);
  if (pts.length <= 4) return null; // a plain cylinder or tube
  const y0 = Math.min(...bakeAll(pts).map((p) => p[1])), axis = straight(s.axis), w = worldAxis(axis);
  const at = add(w >= 0 ? s.c.map((c, k) => (k === w ? 0 : snapValue(c, step, Math.max(0.02, near)))) : s.c, axis, y0);
  pts = pts.map((p) => [p[0], tidy(p[1] - y0), ...(p[2] ? [p[2]] : [])]);
  const B = bakeAll(pts), rmax = Math.max(...B.map((p) => p[0])), top = Math.max(...B.map((p) => p[1]));
  return {
    shape: 'revolve', cut: false, X: basisFor(axis), at, points: pts, holes: [], notes: alike(best) < cuts.length ? ['not the same all round: cut the rest afterwards'] : [],
    numbers: [{ label: 'Largest Ø', measured: 2 * Math.max(...best.pts.map((p) => p[0])), value: tidy(2 * rmax) }, { label: 'Height', measured: Math.max(...best.pts.map((p) => p[1])) - Math.min(...best.pts.map((p) => p[1])), value: tidy(top) }, { label: 'Points', measured: pts.length, value: pts.length }],
  };
}

/** The baked paths of a proposal (outline, holes), for drawing it. */
export const pathsOf = (o) => [o.points, ...o.holes].map(bakeAll);
