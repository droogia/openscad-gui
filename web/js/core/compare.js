// Comparing the model with the STL it rebuilds (v004.4): where material is missing, where
// there is too much, the largest distance between the two surfaces, the volumes. By
// distances, not booleans: two faces 0.001 mm apart are the same face, and the STL may
// have small faults.

import * as G from './geometry.js';
import { add, cross, dot, len, sub, unit } from './recognise.js';
import { nearTri } from './measure.js';

/** Triangles of a mesh in the world: [[a, b, c]…], the empty ones left out. */
export function worldTris(mesh, world = G.identity()) {
  const P = [];
  for (let i = 0; i < mesh.positions.length; i += 3) P.push(G.applyPoint(world, [mesh.positions[i], mesh.positions[i + 1], mesh.positions[i + 2]]));
  const out = [], flip = G.det3(world) < 0, I = mesh.indices;
  for (let i = 0; i < I.length; i += 3) {
    const t = [P[I[i]], P[I[i + 1]], P[I[i + 2]]];
    if (len(cross(sub(t[1], t[0]), sub(t[2], t[0]))) < 1e-10) continue;
    out.push(flip ? [t[0], t[2], t[1]] : t);
  }
  return out;
}

export const volume = (T) => Math.abs(T.reduce((s, [a, b, c]) => s + dot(a, cross(b, c)), 0) / 6);

const areaOf = ([a, b, c]) => len(cross(sub(b, a), sub(c, a))) / 2;

/** Boxes in boxes over the triangles, for the nearest point and for lines. */
export class Tree {
  /** `most`: triangles longer than this are split (long thin ones would fill every box). */
  constructor(list, most = Infinity) {
    const T = [], todo = [...list];
    while (todo.length) {
      const t = todo.pop(), l = [len(sub(t[1], t[0])), len(sub(t[2], t[1])), len(sub(t[0], t[2]))], k = l.indexOf(Math.max(...l));
      if (!(l[k] > most)) { T.push(t); continue; }
      const p = t[k], q = t[(k + 1) % 3], r = t[(k + 2) % 3], h = [0, 1, 2].map((i) => (p[i] + q[i]) / 2);
      todo.push([p, h, r], [h, q, r]);
    }
    this.T = T;
    const box = (l) => {
      const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
      for (const i of l) for (const p of T[i]) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
      return { lo, hi };
    };
    const mid = T.map((t) => [0, 1, 2].map((k) => (t[0][k] + t[1][k] + t[2][k]) / 3));
    const build = (l) => {
      const n = box(l);
      if (l.length <= 6) { n.list = l; return n; }
      const k = [0, 1, 2].reduce((a, b) => (n.hi[b] - n.lo[b] > n.hi[a] - n.lo[a] ? b : a), 0);
      l.sort((a, b) => mid[a][k] - mid[b][k]);
      n.a = build(l.slice(0, l.length >> 1)); n.b = build(l.slice(l.length >> 1));
      return n;
    };
    this.root = T.length ? build(T.map((_, i) => i)) : null;
  }

  /** The distance from p to the nearest triangle; any that is not above `enough` will do. */
  distance(p, enough = 0) {
    if (!this.root) return Infinity;
    let best = Infinity;
    const stop = enough * enough, gap = (n) => { let s = 0; for (let k = 0; k < 3; k++) { const d = p[k] < n.lo[k] ? n.lo[k] - p[k] : p[k] > n.hi[k] ? p[k] - n.hi[k] : 0; s += d * d; } return s; };
    const go = (n) => {
      if (n.list) {
        for (const i of n.list) { const w = sub(nearTri(p, this.T[i]), p), d = dot(w, w); if (d < best) { best = d; if (best <= stop) return; } }
        return;
      }
      const x = gap(n.a), y = gap(n.b), [f, g, u, v] = x <= y ? [n.a, n.b, x, y] : [n.b, n.a, y, x];
      if (u < best && best > stop) go(f);
      if (v < best && best > stop) go(g);
    };
    go(this.root);
    return Math.sqrt(best);
  }

  /** Is p in the solid? */
  inside(p) {
    if (!this.root) return false;
    let yes = 0;
    for (const d of [[0.3642, 0.4811, 0.7974], [-0.6123, 0.3331, 0.7171], [0.2117, -0.8307, 0.5149]]) {
      let best = Infinity, out = false;
      const go = (n) => {
        let t0 = 0, t1 = best;
        for (let k = 0; k < 3; k++) { let a = (n.lo[k] - 1e-9 - p[k]) / d[k], b = (n.hi[k] + 1e-9 - p[k]) / d[k]; if (a > b) [a, b] = [b, a]; if (a > t0) t0 = a; if (b < t1) t1 = b; }
        if (t0 > t1) return;
        if (!n.list) { go(n.a); go(n.b); return; }
        for (const i of n.list) {
          const [A, B, C] = this.T[i], e = sub(B, A), f = sub(C, A), h = cross(d, f), a = dot(e, h);
          if (Math.abs(a) < 1e-14) continue;
          const s = sub(p, A), u = dot(s, h) / a, q = cross(s, e), v = dot(d, q) / a, t = dot(f, q) / a;
          if (u < 0 || v < 0 || u + v > 1 || t <= 1e-9 || t >= best) continue;
          best = t; out = a < 0; // (the line leaves through the back of the triangle)
        }
      };
      go(this.root);
      if (best < Infinity && out) yes++;
    }
    return yes >= 2;
  }
}

/**
 * `T`: the template's triangles, `X`: the model's. Returns { missing, extra: positions of
 * the triangles to colour (a flat list), worst: { d, p, missing }, share: how much of the
 * template's surface the model has, volumes: [template, model] }. In steps, so that the
 * window stays alive: each `yield` is the part done (0 – 1).
 */
export function* compareSteps(T, X, tol = 0.1) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const t of T) for (const p of t) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k]); hi[k] = Math.max(hi[k], p[k]); }
  const A = T.reduce((s, t) => s + areaOf(t), 0);
  // small enough for a 3 mm hole, large enough for a quick answer
  const cell = Math.max(Math.min(len(sub(hi, lo)) / 150, 1), Math.sqrt((2 * A) / 40000), 0.15);
  const t1 = new Tree(T, cell * 8), t2 = new Tree(X, cell * 8);
  yield 0;
  const missing = [], extra = [], worst = { d: 0, p: null, missing: true };
  let done = 0;
  let count = 0;
  const pass = function* pass(list, other, ofTemplate) {
    const emit = (t, m) => {
      const isMissing = X.length ? other.inside(m) !== ofTemplate : true;
      const n = unit(cross(sub(t[1], t[0]), sub(t[2], t[0])));
      for (const p of t) (isMissing ? missing : extra).push(...add(p, n, 0.01));
      if (X.length) for (const p of t) { const d = other.distance(p, worst.d); if (d > worst.d) { worst.d = d; worst.p = p; worst.missing = isMissing; } }
    };
    const go = (t) => {
      const [a, b, c] = t, m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
      const R = Math.sqrt(Math.max(...t.map((p) => { const w = sub(p, m); return dot(w, w); })));
      if (R <= cell || R < tol / 2) {
        if (X.length && other.distance(m, tol) <= tol) return;
        if (ofTemplate) done -= areaOf(t);
        emit(t, m);
        return;
      }
      const l = [len(sub(b, a)), len(sub(c, b)), len(sub(a, c))], k = l.indexOf(Math.max(...l));
      const [p, q, r] = k === 0 ? [a, b, c] : k === 1 ? [b, c, a] : [c, a, b], h = [0, 1, 2].map((i) => (p[i] + q[i]) / 2);
      go([p, h, r]); go([h, q, r]);
    };
    for (const t of list) {
      go(t);
      if (++count % 8 === 0) yield count / (T.length + X.length);
    }
  };
  done = A;
  yield* pass(T, t2, true);
  yield* pass(X, t1, false);
  return { missing, extra, worst, share: A ? Math.max(0, done / A) : 0, volumes: [volume(T), X.length ? volume(X) : 0] };
}

/** The same, all at once. */
export function compare(T, X, tol = 0.1) {
  const g = compareSteps(T, X, tol);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}

/** Everything in the model as one solid: triangles. `parts`: [{ mesh, world }]. */
export function modelTris(parts, wasm = null) {
  if (parts.length < 2 || !wasm) return parts.flatMap((p) => worldTris(p.mesh, p.world));
  const made = [];
  try {
    for (const { mesh, world } of parts) {
      const T = worldTris(mesh, world);
      const m = new wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(T.flat(2)), triVerts: Uint32Array.from({ length: T.length * 3 }, (_, i) => i) });
      m.merge();
      made.push(new wasm.Manifold(m));
    }
    const u = wasm.Manifold.union(made);
    made.push(u);
    const r = u.getMesh();
    return worldTris({ positions: Array.from({ length: (r.vertProperties.length / r.numProp) * 3 }, (_, i) => r.vertProperties[Math.floor(i / 3) * r.numProp + (i % 3)]), indices: Array.from(r.triVerts) });
  } catch {
    return parts.flatMap((p) => worldTris(p.mesh, p.world)); // not closed: as they are
  } finally {
    for (const m of made) { try { m.delete(); } catch { /* freed */ } }
  }
}

/** The solids of the evaluated scene, cuts included: [{ mesh, world }]. */
export function solidsOf(scene) {
  const parts = [], covered = new Set();
  for (const [, r] of scene.csg || []) { if (!r.members) continue; for (const m of r.members) covered.add(m); if (r.mesh) parts.push({ mesh: r.mesh, world: r.frame }); }
  for (const i of scene.instances) {
    if (!i.mesh || !i.visible || i.placeholder || covered.has(i) || (i.role && i.role !== 'solid')) continue;
    let back = false;
    for (let u = i; u; u = u.up) if (u.node.modifier === '%') back = true;
    if (!back) parts.push({ mesh: i.mesh, world: i.world });
  }
  return parts;
}
