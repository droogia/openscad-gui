// Outlines for the Rebuild tool (v004.4): the template cut by a plane, and what the cut
// shows as profile points — true corners, and roundings as rounded corners ([x, y, 'r2']).
//
//   outlineFrom   a flat face, a pocket or a free shape → a prism with its profile
//   regularFrom   an outline that is mostly a hexagon (5 – 8 equal sides) → a regular prism
//   turnedFrom    a round wall of a turned part → a revolved profile

import * as C from './curves.js';
import * as G from './geometry.js';
import { area, clipRight, pointInPolygon } from './polygon2d.js';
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

/** The circle nearest to points (least squares): { c, r } or null. */
function circle(P) {
  const n = P.length, mx = P.reduce((q, p) => q + p[0], 0) / n, my = P.reduce((q, p) => q + p[1], 0) / n;
  let xx = 0, xy = 0, yy = 0, xz = 0, yz = 0, zz = 0;
  for (const p of P) { const x = p[0] - mx, y = p[1] - my, z = x * x + y * y; xx += x * x; xy += x * y; yy += y * y; xz += x * z; yz += y * z; zz += z; }
  const D = xx * yy - xy * xy;
  if (D < 1e-12 * (xx + yy) ** 2) return null;
  const a = (xz * yy - yz * xy) / D / 2, b = (yz * xx - xz * xy) / D / 2;
  return { c: [a + mx, b + my], r: Math.sqrt(zz / n + a * a + b * b) };
}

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
      const P = pts.slice(i, j + 2), q = circle(P);
      if (!q || q.r > 500 || P.some((p) => Math.abs(Math.hypot(p[0] - q.c[0], p[1] - q.c[1]) - q.r) > tol)) break;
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
const touches = (L, A) => L.kind === 'line' && Math.abs(Math.abs(L.n[0] * A.c[0] + L.n[1] * A.c[1] - L.d) - A.r) < 0.02 + 0.005 * A.r;

/** The odd short side many programs leave between an arc and the line it runs into goes with the arc. */
function mend(E) {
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
  return E;
}

/** Lines and arcs → profile points [x, y, kind?]. `snap`: a coordinate, `snapR`: a radius. */
function points(E0, snap, snapR) {
  const E = mend([...E0]);
  const N = E.length, out = [], put = (p, r) => out.push(r ? [p[0], p[1], `r${r}`] : [p[0], p[1]]);
  if (N === 1 && E[0].kind === 'arc') { // a whole circle: four rounded corners
    const { c, r } = E[0], q = snapR(r), [x, y] = c.map(snap);
    return [[1, 1], [-1, 1], [-1, -1], [1, -1]].map(([i, j]) => [tidy(x + i * q), tidy(y + j * q), `r${q}`]);
  }
  const tangent = (A, L, end) => { // the arc runs into the line without a corner
    if (!touches(L, A)) return false;
    const a = A.from + (end ? A.span : 0), s = Math.sign(A.span), d = [-Math.sin(a) * s, Math.cos(a) * s];
    return Math.abs(d[0] * L.n[0] + d[1] * L.n[1]) < Math.sin(8 * DEG);
  };
  for (let i = 0; i < N; i++) {
    const e = E[i], before = E[(i + N - 1) % N], after = E[(i + 1) % N];
    if (e.kind === 'arc') {
      const t0 = tangent(e, before, false), t1 = tangent(e, after, true), P = t0 && t1 && Math.abs(e.span) < 125 * DEG && meet(before, after);
      if (P) { put(P.map(snap), snapR(e.r)); continue; }
      if (!t0) put([e.a[0], e.a[1]].map(snap));
      const m = Math.max(1, Math.ceil(Math.abs(e.span) / (100 * DEG))), half = e.span / m / 2, r = snapR(e.r), c = e.c.map(snap);
      for (let k = 0; k < m; k++) { const a = e.from + half * (2 * k + 1), l = r / Math.cos(half); put([c[0] + l * Math.cos(a), c[1] + l * Math.sin(a)].map((x) => tidy(x)), r); }
      if (!t1 && after.kind !== 'arc') put([e.b[0], e.b[1]].map(snap));
    } else if (after.kind === 'line') {
      const P = meet(e, after);
      put((P && Math.hypot(P[0] - e.b[0], P[1] - e.b[1]) < 0.3 ? P : e.b).map(snap));
    }
  }
  // no point twice, no plain point in the middle of a side
  for (let i = 0; i < out.length && out.length > 3;) {
    const a = out[(i + out.length - 1) % out.length], p = out[i], b = out[(i + 1) % out.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]), off = l ? Math.abs((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / l : 0;
    const along = (p[0] - a[0]) * (b[0] - p[0]) + (p[1] - a[1]) * (b[1] - p[1]);
    if (!p[2] && (Math.hypot(p[0] - a[0], p[1] - a[1]) < 1e-3 || (off < 0.004 && along > 0))) out.splice(i, 1); else i++;
  }
  return out;
}

/** Radii no larger than their sides allow (rounded numbers can miss it by a hair). */
function fit(pts) {
  if (!pts.some((p) => p[2])) return pts;
  for (const x of C.bake(pts).reduced) pts[x.i][2] = `r${Math.floor(x.used * 1000) / 1000}`;
  return pts.map((p) => (p[2] === 'r0' ? [p[0], p[1]] : p));
}

const bakeAll = (pts) => (pts.some((p) => p[2]) ? C.bake(pts).points : pts.map((p) => [p[0], p[1]]));

/** A loop as profile points; the plain polygon when they would not say the same. */
function toPoints(R, loop, h, axes, snap, snapR) {
  const E = elements(R, loop, h, axes), pts = fit(points(E, snap, snapR)), whole = Math.abs(area(loop.pts));
  if (pts.length >= 3 && Math.abs(Math.abs(area(bakeAll(pts))) - whole) < 0.02 * whole + 0.05) return { E, pts };
  return { E, pts: thin(loop.pts, Math.max(0.01, 2 * R.tol)).map((p) => p.map(snap)) };
}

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
export function outlineFrom(R, faces, cut, step = 0.1, { level = null, holes = 'free' } = {}) {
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
  const near = Math.max(0.004, 3 * R.tol);
  const snap = (v) => snapValue(v, step, near), snapR = (r) => snapValue(r, step, Math.max(0.02, near));
  const main = toPoints(R, got.out, h, axes, snap, snapR), notes = box.notes.filter((t) => t.includes('longer'));
  // holes: only those that go all the way through what is made
  const at = (p, d) => add(add(mul(X[0], p[0]), X[1], p[1]), Z, d);
  const found = got.in.map((l) => {
    const e = Math.min(0.05, (hi - lo) / 10), N = l.pts.length, few = Math.max(1, Math.floor(N / 10));
    // empty all the way down, in the middle and all along its border (the space is on the right)
    const probe = [within(l.pts), ...l.pts.flatMap((a, i) => { if (i % few) return []; const L = lineOf(a, l.pts[(i + 1) % N]); return [[0, 1].map((k) => (L.a[k] + L.b[k]) / 2 + L.n[k] * 0.08)]; })];
    const through = cut || !probe.some((p) => Array.from({ length: 9 }, (_, i) => lo + e + ((hi - lo - 2 * e) * i) / 8).some((d) => inside(R, at(p, d))));
    const t = toPoints(R, l, h, axes, snap, snapR);
    return { through, round: t.E.length === 1 && t.E[0].kind === 'arc', pts: t.pts };
  }).filter((x) => x.through);
  const used = holes === 'none' ? [] : found.filter((x) => holes === 'all' || !x.round);
  const left = got.in.length - used.length;
  if (left) notes.push(`${left} hole${left > 1 ? 's' : ''} left out: click ${left > 1 ? 'them' : 'it'} to cut ${left > 1 ? 'them' : 'it'}`);
  // zero-based: the outline's own corner is the origin
  const zero = [0, 1].map((j) => tidy(Math.min(...bakeAll(main.pts).map((p) => p[j]))));
  // (from the lowest corner, the left one: equal outlines have equal points)
  const move = (l) => {
    const q = l.map((p) => [tidy(p[0] - zero[0]), tidy(p[1] - zero[1]), ...(p[2] ? [p[2]] : [])]);
    const i = q.reduce((a, x, j) => (x[1] < q[a][1] - 1e-6 || (x[1] < q[a][1] + 1e-6 && x[0] < q[a][0]) ? j : a), 0);
    return [...q.slice(i), ...q.slice(0, i)];
  };
  const pts = move(main.pts), flat = bakeAll(pts), size = [0, 1].map((j) => tidy(Math.max(...flat.map((p) => p[j]))));
  if (size.some((v) => v < 0.05) || hi - lo < 0.02 || pts.length < 3) return null; // a speck
  const raw = [0, 1].map((j) => { const v = got.out.pts.map((p) => p[j]); return Math.max(...v) - Math.min(...v); });
  return {
    shape: 'prism', cut, X, zero, lo, hi, h: tidy(hi - lo), level: tidy(h), points: pts, holes: used.map((x) => move(x.pts)), holesFound: found.length, elements: main.E, notes,
    numbers: [{ label: 'Width', measured: raw[0], value: size[0] }, { label: 'Depth', measured: raw[1], value: size[1] },
      { label: cut ? 'Deep' : 'Height', measured: box.numbers[k].measured, value: box.numbers[k].value }, { label: 'Points', measured: pts.length, value: pts.length }],
  };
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
