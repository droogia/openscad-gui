// Parametric snapping: Align and Face snap write expressions instead of numbers when
// both objects are simple enough: primitives turned by multiples of 90°, inside groups
// that only translate (no loops). The object's min / center / max along a world axis is
// then a linear expression of its parameters, e.g. top of a plate = base_height / 2.
// Every expression is checked against the actual geometry before it is used.

import * as L from './linear.js';
import * as M from './model.js';
import * as G from './geometry.js';

const EPS = 1e-6;

/** Signed permutation of a rotation (degrees), or null: perm[k] = { j, s } (world k ← local j). */
function axisPermutation(r) {
  if (!r.every((a) => Math.abs(a / 90 - Math.round(a / 90)) < 1e-9)) return null;
  const m = G.rotationXYZ(r);
  const perm = [];
  for (let k = 0; k < 3; k++) {
    for (let j = 0; j < 3; j++) {
      const v = m[j * 4 + k];
      if (Math.abs(Math.abs(v) - 1) < 1e-9) perm[k] = { j, s: Math.sign(v) };
    }
  }
  return perm.length === 3 && perm.every(Boolean) ? perm : null;
}

/** Local extent [lo, hi] of a primitive along its own axis j, as linear forms. */
function localExtent(n0, j) {
  const n = n0.type === 'libcall' ? M.likeNode(n0) : n0; // a library shape that behaves like a primitive
  if (!n) return null;
  const lin = (e) => L.linear(e);
  const half = (x) => L.scale(x, 0.5);
  const radius = (e) => (n.diameter ? half(lin(e)) : lin(e));
  const sym = (R) => [L.scale(R, -1), R];
  switch (n.type) {
    case 'cube': {
      const s = lin(n.size[j]);
      return n.center ? [L.scale(s, -0.5), half(s)] : [L.constant(0), s];
    }
    case 'cylinder': {
      if (j === 2) {
        const h = lin(n.h);
        return n.center ? [L.scale(h, -0.5), half(h)] : [L.constant(0), h];
      }
      if (n.taper) {
        const R = L.linear({ t: 'call', fn: 'max', args: [n.r1, n.r2] });
        return sym(n.diameter ? half(R) : R);
      }
      return sym(radius(n.r));
    }
    case 'sphere': return sym(radius(n.r));
    case 'torus': {
      if (j === 2) return sym(lin(n.r2));
      return sym(L.add(lin(n.r), lin(n.r2)));
    }
    default: return null;
  }
}

/**
 * The min / center / max of node `id` along world axis k as a linear form, or null when
 * it cannot be expressed (or does not match the geometry).
 */
export function feature(p, scene, id, k, mode) {
  const path = M.pathTo(p, id);
  if (!path.length) return null;
  const n = path[path.length - 1];
  const info = scene.nodes.get(id);
  if (!info || !info.mesh) return null;
  let pos = L.constant(0);
  for (const a of path.slice(0, -1)) {
    if (!['group', 'union', 'difference', 'intersection'].includes(a.type)) return null; // loops, mirrors, scales, hulls…
    const ai = scene.nodes.get(a.id);
    if (!ai || ai.r.some((x) => Math.abs(x) > 1e-9)) return null;
    pos = L.add(pos, L.linear(a.translate[k]));
  }
  pos = L.add(pos, L.linear(n.translate[k]));
  const perm = axisPermutation(info.r);
  if (!perm) return null;
  const { j, s } = perm[k];
  const ext = localExtent(n, j);
  if (!ext) return null;
  const [lo, hi] = s > 0 ? ext : [L.scale(ext[1], -1), L.scale(ext[0], -1)];
  const f = mode === 'min' ? L.add(pos, lo) : mode === 'max' ? L.add(pos, hi) : L.add(pos, L.scale(L.add(lo, hi), 0.5));
  // must agree with the drawn geometry (facets can stop short of the radius)
  const b = M.worldBounds(scene, n);
  if (!b) return null;
  const want = mode === 'min' ? b.min[k] : mode === 'max' ? b.max[k] : (b.min[k] + b.max[k]) / 2;
  let got;
  try { got = M.evaluator(p, scene.evaluated)(L.toExpr(f)); } catch { return null; }
  return Math.abs(got - want) < EPS * Math.max(1, Math.abs(want)) ? f : null;
}

/**
 * The new translation along world axis k that puts the `mode` feature of node `id` at
 * `target` (a linear form): { key, expr } or null.
 */
export function solve(p, scene, id, k, mode, target) {
  if (!target) return null;
  const f = feature(p, scene, id, k, mode);
  if (!f) return null;
  const n = M.find(p, id).node;
  const t = L.add(L.sub(target, f), L.linear(n.translate[k]));
  return { key: `translate.${'xyz'[k]}`, expr: L.toExpr(t) };
}

/**
 * Align (spec §7.1) with expressions where possible: [{ id, sets?: [{key, expr}],
 * deltas?: [{key, delta}] }] — the numeric moves are kept for the objects that cannot
 * be expressed.
 */
export function alignChanges(p, scene, ids, refId, axis, mode) {
  const numeric = M.alignMoves(p, scene, ids, refId, axis, mode);
  const target = refId == null ? L.constant(0) : feature(p, scene, refId, axis, mode);
  return numeric.map((c) => {
    const s = target && solve(p, scene, c.id, axis, mode, target);
    return s ? { id: c.id, sets: [s] } : c;
  });
}

/**
 * Face snap with expressions where possible. `a` = { id, face } (the moving object's
 * face), `b` = { id, face }, `numericDelta` = the world delta from faceSnapDelta.
 * Returns the changes for node `moveId`, or null to use the numeric delta as it is.
 */
export function faceSnapChanges(p, scene, moveId, a, b, numericDelta, center) {
  if (a.id !== moveId) return null;
  const k = [0, 1, 2].find((x) => Math.abs(a.face.normal[x]) > 1 - 1e-6);
  if (k === undefined || Math.abs(b.face.normal[k]) < 1 - 1e-6) return null;
  const modeA = a.face.normal[k] > 0 ? 'max' : 'min';
  const modeB = b.face.normal[k] > 0 ? 'max' : 'min';
  // the faces must be the bounding faces of their objects
  const ba = M.worldBounds(scene, scene.nodes.get(a.id).node), bb = M.worldBounds(scene, scene.nodes.get(b.id).node);
  const onBound = (face, box, mode) => Math.abs(face.centroid[k] - (mode === 'max' ? box.max[k] : box.min[k])) < EPS;
  if (!onBound(a.face, ba, modeA) || !onBound(b.face, bb, modeB)) return null;
  const main = solve(p, scene, moveId, k, modeA, feature(p, scene, b.id, k, modeB));
  if (!main) return null;
  const sets = [main], deltas = [];
  if (center) {
    for (const j of [0, 1, 2].filter((x) => x !== k)) {
      const s = solve(p, scene, moveId, j, 'center', feature(p, scene, b.id, j, 'center'));
      if (s) sets.push(s);
      else if (Math.abs(numericDelta[j]) > 1e-9) deltas.push({ key: `translate.${'xyz'[j]}`, delta: numericDelta[j] });
    }
  }
  return [{ id: moveId, sets, deltas }];
}


/**
 * Axis snap with expressions where possible. `a` = { id, axis } on the moving object
 * (`moveId` or a part of it), `b` = { id, axis } on the other one. Only when the axes
 * run along a world axis k; across it (the two other axes) the centre of each part must
 * be on its axis. Returns [{ id: moveId, sets, deltas }] or null (numbers then).
 */
export function axisSnapChanges(p, scene, moveId, a, b, numericDelta) {
  const k = [0, 1, 2].find((x) => Math.abs(Math.abs(b.axis.dir[x]) - 1) < 1e-6);
  if (k === undefined || Math.abs(Math.abs(a.axis.dir[k]) - 1) > 1e-6) return null;
  const mv = M.find(p, moveId);
  if (!mv) return null;
  const ev = (f) => { try { return M.evaluator(p, scene.evaluated)(L.toExpr(f)); } catch { return NaN; } };
  const sets = [], deltas = [];
  for (const j of [0, 1, 2].filter((x) => x !== k)) {
    const fa = feature(p, scene, a.id, j, 'center');
    const fb = b.id == null ? L.constant(b.axis.point[j]) : feature(p, scene, b.id, j, 'center'); // origin axis
    const ok = fa && fb && Math.abs(ev(fa) - a.axis.point[j]) < 1e-6 && Math.abs(ev(fb) - b.axis.point[j]) < 1e-6
      && M.pathTo(p, a.id).some((n) => n.id === moveId);
    if (ok) sets.push({ key: `translate.${'xyz'[j]}`, expr: L.toExpr(L.add(L.sub(fb, fa), L.linear(mv.node.translate[j]))) });
    else if (Math.abs(numericDelta[j]) > 1e-9) deltas.push({ key: `translate.${'xyz'[j]}`, delta: numericDelta[j] });
  }
  return sets.length ? [{ id: moveId, sets, deltas }] : null;
}
