// A lighter copy of an oversampled STL (v004.4), for the Rebuild tool's template only: the
// file and what OpenSCAD draws stay as they are.

import { Tree } from './tree.js';

/**
 * { mesh, was, now, off } — `off`: the farthest (mm) a point can be from where it was — or
 * null: the file is small, or not closed, or has nothing to spare.
 */
export function lighten(mesh, wasm) {
  const was = mesh.indices.length / 3;
  if (!wasm || was < 3000) return null;
  const made = [];
  try {
    const m = new wasm.Mesh({ numProp: 3, vertProperties: Float32Array.from(mesh.positions), triVerts: Uint32Array.from(mesh.indices) });
    m.merge();
    const whole = new wasm.Manifold(m);
    made.push(whole);
    if (!(whole.numTri() > 0)) return null;
    // what changes nothing at all; more only where that leaves far too much: curves traced
    // in steps of hundredths, not the facets of a well-made part
    let off = 0.0005, s = whole.simplify(off);
    made.push(s);
    if (was > 5000) { const t = whole.simplify(0.01); made.push(t); if (t.numTri() < s.numTri() / 2.2 && was / t.numTri() > 6) { s = t; off = 0.01; } }
    const now = s.numTri();
    if (now > was * 0.7) return null;
    const g = s.getMesh(), k = g.numProp, n = g.vertProperties.length / k, positions = new Array(n * 3);
    for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) positions[i * 3 + j] = g.vertProperties[i * k + j];
    const I = g.triVerts, P = positions, at = (i) => [P[3 * i], P[3 * i + 1], P[3 * i + 2]], T = [];
    for (let i = 0; i < I.length; i += 3) T.push([at(I[i]), at(I[i + 1]), at(I[i + 2])]);
    const tree = new Tree(T);
    let far = 0;
    const w = whole.getMesh(), W = w.vertProperties; // (each corner once)
    for (let i = 0; i < W.length; i += w.numProp) far = Math.max(far, tree.distance([W[i], W[i + 1], W[i + 2]], far));
    if (far > 0.03) return null;
    return { mesh: { positions, indices: Array.from(I) }, was, now, off: far };
  } catch { return null; } finally { for (const x of made) { try { x.delete(); } catch { /* freed */ } } }
}
