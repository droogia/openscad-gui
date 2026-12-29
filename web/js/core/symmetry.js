// Where an imported STL is symmetric (v004.4), also when only most of it is: a bracket with
// one odd pocket still has a middle. For a direction (0 X, 1 Y, 2 Z): the plane that mirrors
// the largest share of its surface.

import { Tree } from './tree.js';

const ENOUGH = 0.8; // of the surface has to have its mirror image
const POINTS = 3000;

/** Points spread evenly over triangles [[p, p, p]…], always the same ones. */
function spread(T, n = POINTS) {
  const A = T.map(([a, b, c]) => { const u = b.map((v, k) => v - a[k]), v = c.map((x, k) => x - a[k]); return Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2; });
  const all = A.reduce((s, x) => s + x, 0), out = [];
  let i = 0, sum = A[0] || 0, seed = 1;
  const next = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let k = 0; k < n; k++) {
    const at = ((k + 0.5) / n) * all;
    while (sum < at && i < T.length - 1) sum += A[++i];
    let a = next(), b = next();
    if (a + b > 1) { a = 1 - a; b = 1 - b; }
    out.push(T[i][0].map((v, q) => v + a * (T[i][1][q] - v) + b * (T[i][2][q] - v)));
  }
  return out;
}

/** The middle of triangles in the directions `dirs`: [{ k, at, share, found }]; not found: of their box. */
export function middles(T, dirs = [0, 1], tol = 0.1) {
  if (!T.length) return [];
  const tree = new Tree(T), P = spread(T), few = P.filter((_, i) => i % 8 === 0);
  const shareOf = (k, at, l) => { let on = 0; for (const p of l) { const q = [...p]; q[k] = 2 * at - q[k]; if (tree.distance(q, tol / 2) < tol) on++; } return on / l.length; };
  return dirs.map((k) => {
    let lo = Infinity, hi = -Infinity;
    for (const t of T) for (const p of t) { lo = Math.min(lo, p[k]); hi = Math.max(hi, p[k]); }
    const box = (lo + hi) / 2, faces = [new Map(), new Map()];
    // flat faces that look both ways: the middle between each two of like size
    for (const [a, b, c] of T) {
      const u = b.map((v, q) => v - a[q]), v = c.map((x, q) => x - a[q]), n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
      if (l && Math.abs(n[k]) > 0.999 * l) { const f = faces[n[k] > 0 ? 1 : 0], q = a[k].toFixed(2); f.set(q, (f.get(q) || 0) + l / 2); }
    }
    const [F, B] = faces.map((f) => [...f].sort((x, y) => y[1] - x[1]).slice(0, 12)), votes = new Map([[box.toFixed(2), Infinity]]);
    for (const [x, a] of F) for (const [y, b] of B) if (Math.min(a, b) > 0.8 * Math.max(a, b)) { const m = ((+x + +y) / 2).toFixed(2); votes.set(m, (votes.get(m) || 0) + a + b); }
    const best = [...votes].sort((x, y) => y[1] - x[1]).slice(0, 8).map(([m], i) => ({ at: i ? +m : box, s: shareOf(k, i ? +m : box, few) })).sort((x, y) => y.s - x.s)[0];
    const share = shareOf(k, best.at, P), found = share >= ENOUGH;
    return { k, at: +(found ? best.at : box).toFixed(3), share, found };
  });
}
