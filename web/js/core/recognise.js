// Recognising the surfaces of an imported STL (v004.4): flat faces, round walls (cylinders,
// whole or in part) and regular prisms, within a tolerance, so that files with rounded
// coordinates and uneven triangles work too. Everything is in world coordinates.
//
//   recognise(mesh, world) → { surfaces, of, T, V, N, A, tol, … }
//     surfaces: { kind, tris: [triangle…], area, near: Set of surfaces joined smoothly, … }
//       flat    { n, d }                         n·p = d, n out of the solid
//       round   { axis, c, r, a, b, lo, hi, hole, full, from, span, steps, sides }
//                 a, b: the ends of its axis; lo, hi: the same as distances along `axis`
//                 hole: the material is outside; sides: a regular prism (5 – 12), or 0
//       curved  { form }                         anything else that is smooth; form: see forms.js
//     of: the surface of each triangle (-1: none)

import * as G from './geometry.js';
import { Tree } from './tree.js';
import { nameForms } from './forms.js';

export const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a) => Math.sqrt(a[0] * a[0] + a[1] * a[1] + a[2] * a[2]); // (Math.hypot is much slower)
export const unit = (a) => { const l = len(a); return l > 1e-300 ? mul(a, 1 / l) : [0, 0, 0]; };
const DEG = Math.PI / 180;
const angleOf = (a, b) => Math.atan2(len(cross(a, b)), dot(a, b));
const SMOOTH = 35 * DEG; // the most two facets of a curve may turn ($fn ≥ 11)

/** Two directions square to n (and to each other). */
export function planeAxes(n) {
  const k = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1];
  const u = unit(cross(k, n));
  return [u, cross(n, u)];
}

// ---------------------------------------------------------------- the mesh, joined up

/** Vertices nearer than `w` become one. */
function weld(mesh, world, w) {
  const at = new Int32Array(mesh.positions.length / 3), V = [], ids = new Map();
  for (let i = 0; i < at.length; i++) {
    const p = G.applyPoint(world, [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]]);
    const k = `${p[0]},${p[1]},${p[2]}`;
    let id = ids.get(k);
    if (id === undefined) { id = V.length; V.push(p); ids.set(k, id); }
    at[i] = id;
  }
  const order = Array.from(V.keys()).sort((a, b) => V[a][0] - V[b][0]);
  const to = Int32Array.from(V.keys());
  for (let i = 0; i < order.length; i++) {
    const a = order[i];
    if (to[a] !== a) continue;
    for (let j = i + 1; j < order.length && V[order[j]][0] - V[a][0] <= w; j++) {
      const b = order[j];
      if (to[b] === b && Math.abs(V[b][1] - V[a][1]) <= w && Math.abs(V[b][2] - V[a][2]) <= w) to[b] = a;
    }
  }
  return { V, at: at.map((i) => to[i]) };
}

function join(mesh, world) {
  const flip = G.det3(world) < 0;
  const { V, at } = weld(mesh, world, 1e-3);
  const T = [], N = [], A = [], H = [], src = [];
  const n0 = mesh.indices.length / 3, index = new Int32Array(n0).fill(-1); // triangle of the mesh → ours
  for (let t = 0; t < n0; t++) {
    const v = [at[mesh.indices[t * 3]], at[mesh.indices[t * 3 + 1]], at[mesh.indices[t * 3 + 2]]];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    if (flip) v.reverse();
    const e = [sub(V[v[1]], V[v[0]]), sub(V[v[2]], V[v[1]]), sub(V[v[0]], V[v[2]])];
    const w = cross(e[0], e[1]), l = len(w);
    index[t] = T.length;
    T.push(v); src.push(t);
    N.push(l > 0 ? mul(w, 1 / l) : [0, 0, 0]);
    A.push(l / 2);
    H.push(l / Math.max(len(e[0]), len(e[1]), len(e[2]), 1e-12)); // its height: how far its direction can be trusted
  }
  // the neighbour over each side (-1: none, or more than one)
  const near = new Int32Array(T.length * 3).fill(-1), open = new Map();
  T.forEach((v, t) => {
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3], key = a < b ? a * 67108864 + b : b * 67108864 + a;
      const o = open.get(key);
      if (o === undefined) open.set(key, t * 3 + k);
      else if (o >= 0) { near[o] = t; near[t * 3 + k] = (o / 3) | 0; open.set(key, -1 - o); }
      else { near[(-1 - o)] = -1; }
    }
  });
  return { V, T, N, A, H, near, index, src };
}

// ---------------------------------------------------------------- fitting

/** Eigenvectors of a symmetric 3 × 3 matrix [xx, xy, xz, yy, yz, zz], smallest value first. */
export function eigen([xx, xy, xz, yy, yz, zz]) {
  const a = [[xx, xy, xz], [xy, yy, yz], [xz, yz, zz]], v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 12; sweep++) {
    for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
      if (Math.abs(a[p][q]) < 1e-18) continue;
      const th = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const x = a[k][p], y = a[k][q]; a[k][p] = c * x - s * y; a[k][q] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = a[p][k], y = a[q][k]; a[p][k] = c * x - s * y; a[q][k] = s * x + c * y; }
      for (let k = 0; k < 3; k++) { const x = v[k][p], y = v[k][q]; v[k][p] = c * x - s * y; v[k][q] = s * x + c * y; }
    }
  }
  return [0, 1, 2].map((k) => ({ l: a[k][k], v: [v[0][k], v[1][k], v[2][k]] })).sort((x, y) => x.l - y.l);
}

/** Solve a small linear system (Gauss, with pivots); null when it has no single answer. */
export function solve(M, b) {
  const n = b.length, a = M.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let k = i + 1; k < n; k++) if (Math.abs(a[k][i]) > Math.abs(a[p][i])) p = k;
    if (Math.abs(a[p][i]) < 1e-14) return null;
    [a[i], a[p]] = [a[p], a[i]];
    for (let k = 0; k < n; k++) if (k !== i) { const f = a[k][i] / a[i][i]; if (f) for (let j = i; j <= n; j++) a[k][j] -= f * a[i][j]; }
  }
  return a.map((r, i) => r[n] / r[i]);
}

/** The circle nearest to 2D points (least squares): { x, y, r } or null. */
export function fitCircle(P) {
  if (P.length < 3) return null;
  const mx = P.reduce((s, p) => s + p[0], 0) / P.length, my = P.reduce((s, p) => s + p[1], 0) / P.length;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const p of P) {
    const x = p[0] - mx, y = p[1] - my, z = x * x + y * y, row = [x, y, 1];
    for (let i = 0; i < 3; i++) { for (let j = 0; j < 3; j++) M[i][j] += row[i] * row[j]; b[i] += row[i] * z; }
  }
  const s = solve(M, b);
  if (!s) return null;
  const x = s[0] / 2, y = s[1] / 2, r2 = s[2] + x * x + y * y;
  return r2 > 0 ? { x: x + mx, y: y + my, r: Math.sqrt(r2) } : null;
}

/** A better axis, centre and radius for points that lie on a cylinder (Gauss–Newton). */
function refine(P, c0, d0, r0) {
  let c = c0, d = d0, r = r0;
  for (let pass = 0; pass < 6; pass++) {
    const [u, v] = planeAxes(d), M = Array.from({ length: 5 }, () => [0, 0, 0, 0, 0]), b = [0, 0, 0, 0, 0];
    for (const p of P) {
      const w = sub(p, c), h = dot(w, d), q = add(w, d, -h), l = len(q);
      if (l < 1e-9) continue;
      const e = mul(q, 1 / l), eu = dot(e, u), ev = dot(e, v);
      const row = [-eu, -ev, -h * eu, -h * ev, -1], f = l - r;
      for (let i = 0; i < 5; i++) { for (let j = 0; j < 5; j++) M[i][j] += row[i] * row[j]; b[i] -= row[i] * f; }
    }
    for (let i = 0; i < 5; i++) M[i][i] *= 1 + 1e-9;
    const s = solve(M, b);
    if (!s || s.some((x) => !Number.isFinite(x)) || Math.abs(s[4]) > r) return null;
    c = add(add(c, u, s[0]), v, s[1]);
    d = unit(add(add(d, u, s[2]), v, s[3]));
    r += s[4];
    if (Math.hypot(...s) < 1e-10) break;
  }
  return { c, d, r };
}

// ---------------------------------------------------------------- the surfaces

function segment(J, e, tick) {
  const { V, T, N, A, H, near } = J, n = T.length;
  const of = new Int32Array(n).fill(-1), surfaces = [];
  const loose = (t) => Math.min(Math.PI / 2, Math.atan2(2 * e, H[t])); // how wrong the direction of t can be
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => A[b] - A[a]);

  const plane = (seed) => {
    let nn = N[seed], d = dot(nn, V[T[seed][0]]), list = null;
    for (let pass = 0; pass < 2; pass++) {
      const seen = new Set([seed]);
      list = [seed];
      for (let i = 0; i < list.length; i++) {
        for (let k = 0; k < 3; k++) {
          const u = near[list[i] * 3 + k];
          if (u < 0 || seen.has(u) || of[u] >= 0) continue;
          seen.add(u);
          if (T[u].some((v) => Math.abs(dot(nn, V[v]) - d) > 2 * e)) continue;
          if (angleOf(N[u], nn) > 0.3 * DEG + loose(u)) continue;
          list.push(u);
        }
      }
      const s = list.reduce((x, t) => add(x, N[t], A[t]), [0, 0, 0]);
      nn = unit(s);
      let sd = 0, sa = 0;
      for (const t of list) { sd += A[t] * (dot(nn, V[T[t][0]]) + dot(nn, V[T[t][1]]) + dot(nn, V[T[t][2]])) / 3; sa += A[t]; }
      d = sd / (sa || 1);
    }
    return { n: nn, d, tris: list, area: list.reduce((s, t) => s + A[t], 0) };
  };

  /** The lines between facets along `d`: their ends are on the circle. */
  const ribs = (inside, d) => {
    const pts = [], c = Math.cos(2 * DEG);
    for (const t of inside) {
      for (let k = 0; k < 3; k++) {
        const u = near[t * 3 + k];
        if (u < t || !inside.has(u)) continue;
        const a = V[T[t][k]], b = V[T[t][(k + 1) % 3]], w = sub(b, a), l = len(w);
        if (Math.abs(dot(w, d)) < l * c && len(add(w, d, -dot(w, d))) > 4 * e) continue;
        if (angleOf(N[t], N[u]) < 0.15 * DEG + (loose(t) + loose(u)) / 2) continue;
        pts.push(a, b);
      }
    }
    return pts;
  };

  const cylinder = (P) => {
    // facets around the seed, until they turn enough to tell the axis
    const seed = P.tris[0], seen = new Set(P.tris), list = [...P.tris];
    let far = 0;
    for (let i = 0; i < list.length && list.length < 240 && !(far > 50 * DEG && i > 60); i++) {
      for (let k = 0; k < 3; k++) {
        const u = near[list[i] * 3 + k];
        if (u < 0 || seen.has(u) || of[u] >= 0 || angleOf(N[u], N[list[i]]) > SMOOTH + loose(u)) continue;
        seen.add(u); list.push(u);
        if (H[u] > 8 * e) far = Math.max(far, angleOf(N[u], N[seed]));
      }
    }
    if (far < 8 * DEG) return null;
    // the axis: square to every direction there; roundings that turn both ways have none
    let best = null;
    const near1 = list.filter((t) => H[t] > 4 * e);
    for (const some of [near1, near1.slice(0, 24), near1.slice(0, 80)]) {
      const S = [0, 0, 0, 0, 0, 0];
      let sw = 0;
      for (const t of some) { const m = N[t], w = Math.sqrt(A[t]); sw += w; S[0] += w * m[0] * m[0]; S[1] += w * m[0] * m[1]; S[2] += w * m[0] * m[2]; S[3] += w * m[1] * m[1]; S[4] += w * m[1] * m[2]; S[5] += w * m[2] * m[2]; }
      const E = eigen(S);
      const q = E[0].l / (sw || 1);
      if (E[1].l / (sw || 1) > 1e-3 && (!best || q < best.q)) best = { q, d: E[0].v };
      if (best && best.q < 1e-6) break;
    }
    // the two directions that differ most, too: enough when only some of the facets fit
    const other = near1.reduce((x, t) => { const g = angleOf(N[t], P.n); return g > x[0] && g < 80 * DEG && H[t] > 8 * e ? [g, t] : x; }, [0, -1]);
    const axes = [];
    if (best && best.q < 0.01) axes.push(best.d);
    for (let k = 0; k < 3; k++) { const u = near[seed * 3 + k]; if (u >= 0 && !P.tris.includes(u) && angleOf(N[u], P.n) > 0.5 * DEG && angleOf(N[u], P.n) < SMOOTH) axes.push(unit(cross(P.n, N[u]))); }
    if (other[1] >= 0) axes.push(unit(cross(P.n, N[other[1]])));
    let got = null;
    for (const d of axes) {
      const c = grow(P, d, seen);
      if (c && (!got || c.area > got.area)) got = c;
      if (got && got.area > 0.5 * list.reduce((s, t) => s + A[t], 0)) break;
    }
    return got;
  };

  const grow = (P, d0, first) => {
    const square = (t, d) => Math.abs(dot(N[t], d)) < 0.012 + Math.sin(loose(t));
    let d = d0, c = null, r = 0, inside = new Set([...first].filter((t) => square(t, d)));
    let step = SMOOTH, pts = [];
    for (let pass = 0; pass < 6; pass++) {
      pts = ribs(inside, d);
      if (pts.length < 6) return null;
      const [u, v] = planeAxes(d);
      let q = pts.map((p) => [dot(p, u), dot(p, v)]);
      let f = fitCircle(q);
      if (!f) return null;
      // those that do not belong (the ends of a rounding that goes on differently)
      for (let k = 0; k < 4; k++) {
        const res = q.map((p) => Math.abs(Math.hypot(p[0] - f.x, p[1] - f.y) - f.r)), cut = Math.max(3 * e, [...res].sort((a, b) => a - b)[res.length >> 1] * 3);
        const keep = q.filter((_, i) => res[i] <= cut);
        if (keep.length === q.length || keep.length < 6) break;
        pts = pts.filter((_, i) => res[i] <= cut); q = keep;
        f = fitCircle(q);
        if (!f) return null;
      }
      if (f.r > 2000) return null;
      let C = { c: add(mul(u, f.x), v, f.y), d, r: f.r };
      if (pass > 0) C = refine(pts, C.c, d, C.r) || C;
      if (angleOf(C.d, d) > 10 * DEG && angleOf(mul(C.d, -1), d) > 10 * DEG) return null;
      ({ c, d, r } = C);
      const was = inside.size;
      const out = new Set(), todo = [];
      let most = 0;
      const fits = (t) => {
        if (of[t] >= 0 || !square(t, d)) return false;
        const m = mul(V[T[t][0]], 0);
        for (const k of T[t]) {
          const w = sub(V[k], c), l = len(add(w, d, -dot(w, d)));
          if (l > r + 3 * e || l < r * Math.cos(step / 2) - 3 * e) return false;
          m[0] += V[k][0] / 3; m[1] += V[k][1] / 3; m[2] += V[k][2] / 3;
        }
        const w = sub(m, c), rad = unit(add(w, d, -dot(w, d)));
        const g = angleOf(N[t], rad);
        return Math.min(g, Math.PI - g) < step / 2 + 2 * DEG + loose(t);
      };
      for (const t of P.tris) if (fits(t)) { out.add(t); todo.push(t); }
      if (!todo.length) return null;
      while (todo.length) {
        const t = todo.pop();
        for (let k = 0; k < 3; k++) {
          const x = near[t * 3 + k];
          if (x < 0 || out.has(x) || angleOf(N[x], N[t]) > step + loose(x) + loose(t) || !fits(x)) continue;
          out.add(x); todo.push(x);
        }
      }
      inside = out;
      // the largest turn between two of its facets: how far inside the circle a point can be
      for (const t of inside) for (let k = 0; k < 3; k++) { const x = near[t * 3 + k]; if (x > t && inside.has(x) && H[t] > 8 * e && H[x] > 8 * e) most = Math.max(most, angleOf(N[t], N[x])); }
      if (most > 0) step = Math.min(SMOOTH, most * 1.3 + 0.5 * DEG);
      if (pass > 1 && inside.size === was) break;
    }
    return round([...inside], c, d, r, pts);
  };

  /** A round wall from its triangles; null when it is not one after all. */
  const round = (tris, c0, d0, r, pts, sides = 0) => {
    let d = d0;
    // the axis points up, or right, or back
    const k = [2, 0, 1].find((i) => Math.abs(d[i]) > 0.5) ?? 0;
    if (d[k] < 0) d = mul(d, -1);
    const [u, v] = planeAxes(d);
    const at = (p) => { const w = sub(p, c0); return Math.atan2(dot(w, v), dot(w, u)); };
    // the facets' borders seen along the axis: enough of them, and how far they go round
    const ang = pts.map(at).sort((a, b) => a - b), lines = [];
    const same = Math.max(0.4 * DEG, (3 * e) / r);
    for (const a of ang) if (!lines.length || a - lines[lines.length - 1] > same) lines.push(a);
    if (lines.length > 1 && lines[0] + 2 * Math.PI - lines[lines.length - 1] < same) lines.pop();
    if (lines.length < 3) return null;
    const verts = [...new Set(tris.flatMap((t) => T[t]))], all = verts.map((i) => at(V[i])).sort((a, b) => a - b);
    let gap = all[0] + 2 * Math.PI - all[all.length - 1], from = all[0];
    for (let i = 1; i < all.length; i++) if (all[i] - all[i - 1] > gap) { gap = all[i] - all[i - 1]; from = all[i]; }
    // whole: no gap much larger than the facets are wide
    const wide = lines.map((x, i) => (i ? x - lines[i - 1] : x + 2 * Math.PI - lines[lines.length - 1])).sort((x, y) => x - y);
    const full = gap <= wide[Math.max(0, wide.length - 2)] * 1.6 + 0.5 * DEG;
    let lo = Infinity, hi = -Infinity;
    for (const i of verts) { const h = dot(V[i], d); lo = Math.min(lo, h); hi = Math.max(hi, h); }
    const c = add(c0, d, -dot(c0, d)); // the axis at height 0
    let inward = 0, area = 0;
    for (const t of tris) {
      const w = sub(V[T[t][0]], c), q = add(w, d, -dot(w, d));
      inward += A[t] * Math.sign(-dot(q, N[t]));
      area += A[t];
    }
    if (!sides) {
      if ((full ? 2 * Math.PI : 2 * Math.PI - gap) < 15 * DEG) return null;
      // a ring of a sphere or of a rounding: short, and going on smoothly at both ends
      if (hi - lo < 0.25 * r) {
        const S = new Set(tris);
        let on = 0, rim = 0;
        for (const t of tris) for (let j = 0; j < 3; j++) {
          const x = near[t * 3 + j], w = sub(V[T[t][(j + 1) % 3]], V[T[t][j]]);
          if (x < 0 || S.has(x) || Math.abs(dot(unit(w), d)) > 0.5) continue;
          rim += len(w);
          if (angleOf(N[x], N[t]) < 20 * DEG && H[x] > 4 * e && len(w) < 0.6 * r) on += len(w);
        }
        if (on > 0.8 * rim) return null;
      }
    }
    return {
      kind: 'round', tris, area, axis: d, c, r, lo, hi, a: add(c, d, lo), b: add(c, d, hi), hole: inward > 0,
      full, from, span: full ? 360 : (2 * Math.PI - gap) / DEG, steps: lines.length, sides, first: lines[0],
    };
  };

  const put = (s) => { const k = surfaces.length; surfaces.push(s); for (const t of s.tris) of[t] = k; };

  let looked = 0;
  for (const t of order) {
    if (++looked % 500 === 0) tick(looked / n);
    if (of[t] >= 0 || H[t] < 4 * e) continue;
    const P = plane(t);
    // how its border goes on: smoothly into other small facets, or not
    const S = new Set(P.tris);
    let soft = 0, all = 0;
    const others = [], bends = [];
    for (const x of P.tris) for (let k = 0; k < 3; k++) {
      const y = near[x * 3 + k];
      if (y >= 0 && S.has(y)) continue;
      const l = len(sub(V[T[x][(k + 1) % 3]], V[T[x][k]]));
      all += l;
      const g = y >= 0 ? angleOf(N[x], N[y]) : Math.PI;
      if (g >= SMOOTH + (y >= 0 ? loose(y) : 0)) continue;
      soft += l;
      others.push([of[y] < 0 ? A[y] : surfaces[of[y]].area, l]);
      if (g > 0.5 * DEG + 2 * loose(y)) bends.push([unit(cross(P.n, N[y])), l]);
    }
    // it bends two ways: part of a sphere or of a rounding along a curve, not a wall
    const main = bends.reduce((b, c) => (c[1] > b[1] ? c : b), [null, 0])[0];
    const twice = main && bends.reduce((q, [d, l]) => q + (Math.abs(dot(d, main)) < 0.8 ? l : 0), 0) > 0.25 * bends.reduce((q, b) => q + b[1], 0);
    if (soft > 0 && !twice) {
      const C = cylinder(P);
      if (C && C.area > P.area * 1.3) { put(C); continue; }
    }
    // the middle one along its border: slivers in between do not count
    others.sort((a, b) => a[0] - b[0]);
    let half = others.reduce((q, x) => q + x[1], 0) / 2, like = 0;
    for (const [a, l] of others) { like = a; half -= l; if (half <= 0) break; }
    // the facet of a curved surface: smooth all round, and its neighbours are like it
    if (soft > all * 0.5 && P.area < 8 * like) continue;
    put({ kind: 'flat', n: P.n, d: P.d, tris: P.tris, area: P.area });
  }

  prisms();
  chains();
  // what is left: slivers go with the neighbour they lie on, the rest are curved surfaces
  for (let pass = 0; pass < 6; pass++) {
    let some = false;
    for (let t = 0; t < n; t++) {
      if (of[t] >= 0) continue;
      for (let k = 0; k < 3 && of[t] < 0; k++) {
        const u = near[t * 3 + k], s = u >= 0 && of[u] >= 0 ? surfaces[of[u]] : null;
        if (!s) continue;
        const on = s.kind === 'flat' ? T[t].every((v) => Math.abs(dot(s.n, V[v]) - s.d) < 3 * e) && (H[t] < 8 * e || angleOf(N[t], s.n) < DEG + loose(t))
          : H[t] < 8 * e && T[t].every((v) => { const w = sub(V[v], s.c); return Math.abs(len(add(w, s.axis, -dot(w, s.axis))) - s.r) < 3 * e + s.r * 0.005; });
        if (on) { of[t] = of[u]; s.tris.push(t); s.area += A[t]; some = true; }
      }
    }
    if (!some) break;
  }
  for (let t = 0; t < n; t++) {
    if (of[t] >= 0) continue;
    const list = [t], k0 = surfaces.length;
    of[t] = k0;
    for (let i = 0; i < list.length; i++) for (let k = 0; k < 3; k++) {
      const u = near[list[i] * 3 + k];
      if (u < 0 || of[u] >= 0 || angleOf(N[u], N[list[i]]) > SMOOTH + loose(u) + loose(list[i])) continue;
      of[u] = k0; list.push(u);
    }
    surfaces.push({ kind: 'curved', tris: list, area: list.reduce((s, x) => s + A[x], 0) });
  }
  // a short wall that leans by less than can be told along X, Y or Z: it stands along it
  for (const s of surfaces) {
    if (s.kind !== 'round') continue;
    const k = [0, 1, 2].find((i) => Math.abs(s.axis[i]) > Math.cos(2 * DEG)), lean = k === undefined ? 1 : Math.sqrt(Math.max(0, 1 - s.axis[k] ** 2));
    if (k === undefined || lean < 1e-6 || (lean * (s.hi - s.lo)) / 2 > 0.02) continue;
    const m = add(s.c, s.axis, (s.lo + s.hi) / 2), d = [0, 1, 2].map((i) => (i === k ? 1 : 0));
    s.axis = d; s.c = add(m, d, -m[k]);
    s.lo = Infinity; s.hi = -Infinity;
    for (const t of s.tris) for (const v of T[t]) { s.lo = Math.min(s.lo, V[v][k]); s.hi = Math.max(s.hi, V[v][k]); }
    s.a = add(s.c, d, s.lo); s.b = add(s.c, d, s.hi);
  }
  nameForms(J, of, surfaces, e);
  for (const s of surfaces) { s.near = new Set(); s.edges = new Map(); }
  for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
    const u = near[t * 3 + k];
    if (u < 0 || of[u] === of[t]) continue;
    const s = surfaces[of[t]], o = of[u], a = V[T[t][k]], b = V[T[t][(k + 1) % 3]], w = sub(b, a), l = len(w);
    if (angleOf(N[u], N[t]) < SMOOTH) s.near.add(o);
    // the border with each neighbour: its length, and whether the neighbour rises (an inside edge)
    const g = s.edges.get(o) || { l: 0, rise: 0 };
    g.l += l;
    g.rise += l * Math.sign(dot(cross(N[t], N[u]), w) * -1);
    s.edges.set(o, g);
  }
  return { surfaces, of };

  /** Pieces of a rounding along a curve, each a bit of a cylinder: one curved surface. */
  function chains() {
    const up = surfaces.map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i]; return i; };
    const partial = (s) => s.kind === 'round' && !s.sides && (!s.full || s.hi - s.lo < 2 * s.r); // (whole ones: the tube of a ring)
    for (let t = 0; t < n; t++) for (let k = 0; k < 3; k++) {
      const u = near[t * 3 + k], i = of[t], j = u >= 0 ? of[u] : -1;
      if (i < 0 || j <= i || !partial(surfaces[i]) || !partial(surfaces[j])) continue;
      const a = surfaces[i], b = surfaces[j], c = Math.abs(dot(a.axis, b.axis));
      if (Math.abs(a.r / b.r - 1) < 0.02 && c < 0.9999 && c > Math.cos(SMOOTH) && a.hole === b.hole && angleOf(N[t], N[u]) < SMOOTH) up[root(i)] = root(j);
    }
    const count = new Map();
    up.forEach((_, i) => count.set(root(i), (count.get(root(i)) || 0) + 1));
    const drop = new Set(up.map((_, i) => i).filter((i) => count.get(root(i)) > 1));
    if (!drop.size) return;
    const to = new Map(), left = [];
    surfaces.forEach((x, i) => { if (!drop.has(i)) { to.set(i, left.length); left.push(x); } });
    surfaces.length = 0; surfaces.push(...left);
    for (let t = 0; t < n; t++) if (of[t] >= 0) of[t] = to.has(of[t]) ? to.get(of[t]) : -1;
  }

  /** Rings of 5 – 12 equal flat sides: regular prisms (nut pockets, coarse holes). */
  function prisms() {
    const sidesOf = (i) => { // flat neighbours over straight borders
      const s = surfaces[i], m = new Map();
      for (const t of s.tris) for (let k = 0; k < 3; k++) { const u = near[t * 3 + k]; if (u >= 0 && of[u] !== i && of[u] >= 0 && surfaces[of[u]].kind === 'flat') { if (!m.has(of[u])) m.set(of[u], []); m.get(of[u]).push(V[T[t][k]], V[T[t][(k + 1) % 3]]); } }
      return m;
    };
    const gone = new Set();
    surfaces.slice().forEach((s, i) => {
      if (s.kind !== 'flat' || gone.has(i)) return;
      for (const [j] of sidesOf(i)) {
        const g = angleOf(s.n, surfaces[j].n), m = Math.round((2 * Math.PI) / g);
        if (m < 5 || m > 12 || Math.abs(g - (2 * Math.PI) / m) > 1 * DEG || gone.has(j)) continue;
        const d = unit(cross(s.n, surfaces[j].n)), ring = [i], pts = [];
        let cur = i, ok = false;
        for (let k = 0; k < m; k++) {
          const next = [...sidesOf(cur)].find(([q]) => !gone.has(q) && angleOf(surfaces[q].n, surfaces[cur].n) - g < DEG && Math.abs(dot(surfaces[q].n, d)) < 0.02 && dot(cross(surfaces[cur].n, surfaces[q].n), d) > 0 && Math.abs(angleOf(surfaces[q].n, surfaces[cur].n) - g) < DEG);
          if (!next) break;
          pts.push(...next[1]);
          if (next[0] === i) { ok = k === m - 1; break; }
          if (ring.includes(next[0])) break;
          ring.push(next[0]); cur = next[0];
        }
        if (!ok) continue;
        const [u, v] = planeAxes(d), f = fitCircle(pts.map((p) => [dot(p, u), dot(p, v)]));
        if (!f || pts.some((p) => Math.abs(Math.hypot(dot(p, u) - f.x, dot(p, v) - f.y) - f.r) > 4 * e + f.r * 0.002)) continue;
        const R = round(ring.flatMap((q) => surfaces[q].tris), add(mul(u, f.x), v, f.y), d, f.r, pts, m);
        if (!R) continue;
        R.full = true; R.span = 360;
        for (const q of ring) gone.add(q);
        surfaces[i] = R;
        for (const t of R.tris) of[t] = i;
        break;
      }
    });
    if (!gone.size) return;
    // the sides taken by a prism leave the list
    const to = new Map(), left = [];
    surfaces.forEach((s, i) => { if (!gone.has(i) || s.kind === 'round') { to.set(i, left.length); left.push(s); } });
    surfaces.length = 0; surfaces.push(...left);
    for (let t = 0; t < n; t++) if (of[t] >= 0) of[t] = to.get(of[t]);
  }
}

/**
 * How rough the coordinates are: where two triangles are all but in one plane, how far
 * the second is from the plane of the first. A clean file: 0.0005 mm (the least used).
 */
function roughness(J) {
  const off = [];
  for (let t = 0; t < J.T.length; t++) for (let k = 0; k < 3; k++) {
    const u = J.near[t * 3 + k];
    if (u <= t) continue;
    const g = angleOf(J.N[t], J.N[u]);
    if (g < 0.7 * DEG) off.push(Math.sin(g) * Math.min(J.H[t], J.H[u]));
  }
  if (off.length < 4) return 5e-4;
  off.sort((a, b) => a - b);
  return Math.min(0.03, Math.max(5e-4, 3 * off[Math.floor(off.length * 0.8)]));
}

/** Read a mesh (`tol`: how far a point may be from its surface; null: from the file itself; `tick`: told the part done). */
export function recognise(mesh, world = G.identity(), tol = null, tick = () => {}) {
  const J = join(mesh, world);
  const whole = J.A.reduce((s, a) => s + a, 0) || 1;
  const e = tol || roughness(J), best = segment(J, e, tick);
  best.tol = e;
  best.share = best.surfaces.reduce((s, x) => s + (x.kind === 'curved' ? 0 : x.area), 0) / whole;
  const box = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity] };
  for (const v of new Set(J.T.flat())) for (let k = 0; k < 3; k++) { box.min[k] = Math.min(box.min[k], J.V[v][k]); box.max[k] = Math.max(box.max[k], J.V[v][k]); }
  return { ...J, ...best, area: whole, box };
}

/** The surface a triangle of the mesh belongs to. */
export function surfaceOf(R, tri) {
  const t = R.index[tri];
  return t >= 0 && R.of[t] >= 0 ? R.surfaces[R.of[t]] : null;
}

/** The triangles of a surface, as points. */
export const trisOf = (R, s) => s.tris.map((t) => R.T[t].map((v) => R.V[v]));

/**
 * Where a line from p along d meets the mesh: [{ t, out, tri }] nearest first; out: it
 * leaves the solid there.
 */
export const shoot = (R, p, d) => treeOf(R).shoot(p, d);

/** Is a point in the material? */
export const inside = (R, p) => treeOf(R).inside(p);

const trees = new WeakMap();
/** The search tree of a template, made when it is first asked for. */
export function treeOf(R) {
  let t = trees.get(R);
  if (!t) { t = new Tree(R.T.map((v) => [R.V[v[0]], R.V[v[1]], R.V[v[2]]])); trees.set(R, t); }
  return t;
}
