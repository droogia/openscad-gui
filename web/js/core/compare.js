// Comparing the model with the STL it rebuilds (v005.0): where material is missing, where
// there is too much, the largest distance between the two surfaces, the volumes. By
// distances, not booleans: two faces 0.001 mm apart are the same face, and the STL may
// have small faults.

import * as G from './geometry.js';
import { add, cross, dot, len, sub, unit } from './recognise.js';
import { Tree } from './tree.js';

export { Tree };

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
  const size = cell * 1.8, fine = Math.max(size / 5, 0.15); // the longest side of the pieces looked at; along a border
  const t1 = new Tree(T, cell * 8), t2 = new Tree(X, cell * 8), total = A + X.reduce((s, t) => s + areaOf(t), 0);
  let doneArea = 0;
  yield 0;
  const missing = [], extra = [], worst = { d: 0, p: null, missing: true };
  let done = 0;
  let count = 0;
  const pass = function* pass(list, other, ofTemplate) {
    const emit = (P, m) => { // a piece of a triangle that is too far away: 3 or 4 corners
      const isMissing = X.length ? other.inside(m) !== ofTemplate : true, to = isMissing ? missing : extra;
      const n = unit(cross(sub(P[1], P[0]), sub(P[2], P[0])));
      for (let i = 2; i < P.length; i++) for (const p of [P[0], P[i - 1], P[i]]) to.push(p[0] + n[0] * 0.01, p[1] + n[1] * 0.01, p[2] + n[2] * 0.01);
      if (ofTemplate) for (let i = 2; i < P.length; i++) done -= areaOf([P[0], P[i - 1], P[i]]);
      if (X.length) for (const p of P) { const d = other.distance(p, worst.d); if (d > worst.d) { worst.d = d; worst.p = p; worst.missing = isMissing; } }
    };
    const todo = [];
    for (const t0 of list) {
      todo.push(t0);
      while (todo.length) {
        if (++count % 400 === 0) yield doneArea / total;
        const t = todo.pop(), [a, b, c] = t, m = [0, 1, 2].map((k) => (a[k] + b[k] + c[k]) / 3);
        const l0 = len(sub(b, a)), l1 = len(sub(c, b)), l2 = len(sub(a, c)), most = Math.max(l0, l1, l2);
        cut: if (most <= size) {
          if (!X.length) { doneArea += areaOf(t); emit(t, m); continue; }
          // the line between near and far runs through it: cut it there, not around it
          const far = t.map((p) => other.distance(p, tol / 4) - tol), up = far.map((d) => d > 0), k = up.filter(Boolean).length;
          if (k && most > fine && Math.min(...far.map(Math.abs)) < most) break cut; // the border is near: smaller pieces
          doneArea += areaOf(t);
          if (k === 0) { if (most > tol && other.distance(m, tol) > tol) emit(t, m); continue; }
          if (k === 3) { emit(t, m); continue; }
          const P = [];
          for (let i = 0; i < 3; i++) {
            const j = (i + 1) % 3;
            if (up[i]) P.push(t[i]);
            if (up[i] !== up[j]) {
              let x = up[i] ? t[j] : t[i], y = up[i] ? t[i] : t[j]; // near, far: halve until it is found
              for (let s = 0; s < 6; s++) { const h = [(x[0] + y[0]) / 2, (x[1] + y[1]) / 2, (x[2] + y[2]) / 2]; if (other.distance(h, tol / 4) > tol) y = h; else x = h; }
              P.push(y);
            }
          }
          const c1 = [0, 1, 2].map((q) => P.reduce((s, p) => s + p[q], 0) / P.length);
          emit(P, c1);
          continue;
        }
        const [p, q, r] = most === l0 ? [a, b, c] : most === l1 ? [b, c, a] : [c, a, b], h = [0, 1, 2].map((i) => (p[i] + q[i]) / 2);
        todo.push([p, h, r], [h, q, r]);
      }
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
