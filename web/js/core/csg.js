// Real booleans for the viewport (difference, intersection and what is inside them),
// computed with the Manifold library — the geometry kernel of recent OpenSCAD versions.
// The library (a WASM module) is passed in, so that this file stays testable in Node.

import * as G from './geometry.js';

const CSG_TYPES = new Set(['difference', 'intersection']);
const isOperand = (c) => c.visible && c.modifier !== '%';

/** Inside a % (background) object: not part of the model, as in OpenSCAD. */
export function isBackground(inst) {
  for (let u = inst; u; u = u.up) if (u.node.modifier === '%') return true;
  return false;
}

/**
 * The instances where a boolean result is drawn: differences and intersections that
 * are not inside another one (the outer one includes them).
 */
export function csgRoots(scene) {
  const roots = [];
  for (const inst of scene.instances) {
    if (!CSG_TYPES.has(inst.node.type) || !inst.visible || inst.role === 'part' || isBackground(inst)) continue;
    let u = inst.up, inside = false;
    while (u) { if (CSG_TYPES.has(u.node.type) || u.node.type === 'hull' || u.node.type === 'minkowski') { inside = true; break; } u = u.up; }
    if (!inside) roots.push(inst);
  }
  return roots;
}

/**
 * Compute the result of every root: Map root instance → { mesh, members } (mesh in world
 * coordinates; members: the instances inside, drawn by the result) or { error }.
 */
export function computeCsg(scene, wasm) {
  const { Manifold, Mesh } = wasm;
  const kids = new Map();
  for (const inst of scene.instances) {
    if (!inst.up) continue;
    if (!kids.has(inst.up)) kids.set(inst.up, []);
    kids.get(inst.up).push(inst);
  }
  const out = new Map();
  for (const root of csgRoots(scene)) {
    const made = []; // every Manifold object, freed at the end
    const members = new Set();
    const keep = (m) => { made.push(m); return m; };
    const leaf = (inst) => {
      const pos = new Float32Array(inst.mesh.positions.length);
      for (let i = 0; i < pos.length; i += 3) {
        const p = G.applyPoint(inst.world, [inst.mesh.positions[i], inst.mesh.positions[i + 1], inst.mesh.positions[i + 2]]);
        pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2];
      }
      const idx = Uint32Array.from(inst.mesh.indices);
      if (G.det3(inst.world) < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      const mesh = new Mesh({ numProp: 3, vertProperties: pos, triVerts: idx });
      mesh.merge();
      const m = keep(new Manifold(mesh));
      const st = m.status();
      if (st !== 'NoError' && st !== 0) throw new Error(`“${inst.node.name}” is not a closed solid (${st})`);
      return m;
    };
    const build = (inst) => {
      if (inst.node.modifier === '%') return null; // drawn on its own, as a background ghost
      if (inst.placeholder) return null; // not drawn yet: shown on its own, never cuts or adds
      members.add(inst);
      if (!inst.visible) return null;
      if (inst.mesh) return leaf(inst); // primitives, hulls, library shapes, imports
      // the operands are the child objects: every copy a loop (or a mirror) makes of a
      // child is part of one operand, their union, as in OpenSCAD
      const mine = kids.get(inst) || [];
      const parts = [];
      for (const ch of inst.node.children || []) {
        const copies = mine.filter((k) => k.node === ch);
        const got = copies.map(build).filter(Boolean);
        // in the model: not hidden (*), not background (%), not under a false condition
        const present = isOperand(ch) && (copies.length ? copies.some((k) => !k.inactive) : ch.type === 'for');
        parts.push({ present, m: got.length > 1 ? keep(Manifold.union(got)) : got[0] || null });
      }
      // children of a linked copy's shape (not in inst.node.children)
      const others = mine.filter((k) => !(inst.node.children || []).includes(k.node)).map(build).filter(Boolean);
      if (inst.node.type === 'difference') {
        // the base is the first child in the model, even when it makes nothing
        const b = parts.findIndex((x) => x.present);
        if (b < 0 || !parts[b].m) return null;
        const rest = parts.slice(b + 1).map((x) => x.m).filter(Boolean);
        return rest.length ? keep(parts[b].m.subtract(keep(Manifold.union(rest)))) : parts[b].m;
      }
      const some = parts.map((x) => x.m).filter(Boolean).concat(others);
      if (!some.length) return null;
      if (inst.node.type === 'intersection') return some.reduce((a, b) => keep(a.intersect(b)));
      return some.length === 1 ? some[0] : keep(Manifold.union(some));
    };
    try {
      const m = build(root);
      if (m) {
        const r = m.getMesh();
        const n = r.numProp;
        const positions = new Float32Array((r.vertProperties.length / n) * 3);
        for (let i = 0, j = 0; i < r.vertProperties.length; i += n, j += 3) {
          positions[j] = r.vertProperties[i]; positions[j + 1] = r.vertProperties[i + 1]; positions[j + 2] = r.vertProperties[i + 2];
        }
        out.set(root, { mesh: { positions, indices: Array.from(r.triVerts) }, members });
      } else {
        out.set(root, { mesh: null, members });
      }
    } catch (e) {
      out.set(root, { error: String(e.message || e) });
    } finally {
      for (const m of made) { try { m.delete(); } catch { /* already freed */ } }
    }
  }
  return out;
}
