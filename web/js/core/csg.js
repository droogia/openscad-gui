// Real booleans for the viewport (difference, intersection and what is inside them),
// computed with the Manifold library — the geometry kernel of recent OpenSCAD versions.
// The library (a WASM module) is passed in, so that this file stays testable in Node.

import * as G from './geometry.js';
import { meshKey } from './meshkey.js';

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

/** Results kept between refreshes (v004.2), the least recently used dropped first. */
export class CsgCache {
  constructor(maxEntries = 200, maxIndices = 6e6) { this.map = new Map(); this.maxEntries = maxEntries; this.maxIndices = maxIndices; this.indices = 0; this.computed = 0; }

  get(key) {
    const r = this.map.get(key);
    if (r) { this.map.delete(key); this.map.set(key, r); }
    return r;
  }

  set(key, r) {
    this.map.set(key, r);
    this.indices += r.mesh ? r.mesh.indices.length : 0;
    for (const [k, old] of this.map) {
      if (k === key || (this.map.size <= this.maxEntries && this.indices <= this.maxIndices)) break;
      this.map.delete(k);
      this.indices -= old.mesh ? old.mesh.indices.length : 0;
    }
  }
}

/** A turn and a move only: no scale, no mirror. */
function isRigid(m) {
  const dot = (a, b) => m[a] * m[b] + m[a + 1] * m[b + 1] + m[a + 2] * m[b + 2];
  return [[0, 0, 1], [4, 4, 1], [8, 8, 1], [0, 4, 0], [0, 8, 0], [4, 8, 0]].every(([a, b, v]) => Math.abs(dot(a, b) - v) < 1e-9) && G.det3(m) > 0;
}

/**
 * Compute the result of every root: Map root instance → { mesh, frame, members } or
 * { error }. The mesh is in the axes of `frame` (a matrix to world coordinates; the
 * identity without a cache); members: the instances inside, drawn by the result.
 *
 * With a `cache` a boolean is computed only when something in it changed: its key is made
 * of the meshes inside and their places relative to it, so moving it, selecting, or
 * another copy made by a loop costs nothing.
 */
export function computeCsg(scene, wasm, cache = null) {
  const { Manifold, Mesh } = wasm;
  const kids = new Map();
  for (const inst of scene.instances) {
    if (!inst.up) continue;
    if (!kids.has(inst.up)) kids.set(inst.up, []);
    kids.get(inst.up).push(inst);
  }
  const out = new Map();
  for (const root of csgRoots(scene)) {
    const members = new Set();
    const frame = cache && isRigid(root.world) ? root.world : G.identity();
    const toFrame = G.invertRigid(frame);

    // what is to be computed, as a tree, with its key
    const plan = (inst) => {
      if (inst.node.modifier === '%') return null; // drawn on its own, as a background ghost
      if (inst.placeholder) return null; // not drawn yet: shown on its own, never cuts or adds
      members.add(inst);
      if (!inst.visible) return null;
      if (inst.mesh) { // primitives, hulls, library shapes, imports
        const m = G.multiply(toFrame, inst.world);
        const key = cache ? `${meshKey(inst.mesh)}@${m.map((v) => Math.round(v * 1e7) / 1e7 + 0).join()}${JSON.stringify(inst.node.name)}` : '';
        return { inst, m, key };
      }
      // the operands are the child objects: every copy a loop (or a mirror) makes of a
      // child is part of one operand, their union, as in OpenSCAD
      const mine = kids.get(inst) || [];
      const parts = [];
      for (const ch of inst.node.children || []) {
        const copies = mine.filter((k) => k.node === ch);
        // in the model: not hidden (*), not background (%), not under a false condition
        const present = isOperand(ch) && (copies.length ? copies.some((k) => !k.inactive) : ch.type === 'for');
        parts.push({ present, got: copies.map(plan).filter(Boolean) });
      }
      // children of a linked copy's shape (not in inst.node.children)
      const others = mine.filter((k) => !(inst.node.children || []).includes(k.node)).map(plan).filter(Boolean);
      const type = inst.node.type === 'difference' || inst.node.type === 'intersection' ? inst.node.type : 'union';
      const list = (l) => l.map((x) => x.key).join('+');
      return { type, parts, others, key: cache ? `${type}(${parts.map((x) => `${x.present ? 1 : 0}:${list(x.got)}`).join('|')}/${list(others)})` : '' };
    };
    const tree = plan(root);
    if (!tree) { out.set(root, { mesh: null, frame, members }); continue; }
    const known = cache && cache.get(tree.key);
    if (known) { out.set(root, { ...known, frame, members }); continue; }

    const made = []; // every Manifold object, freed at the end
    const keep = (m) => { made.push(m); return m; };
    const leaf = ({ inst, m: at }) => {
      const pos = new Float32Array(inst.mesh.positions.length);
      for (let i = 0; i < pos.length; i += 3) {
        const p = G.applyPoint(at, [inst.mesh.positions[i], inst.mesh.positions[i + 1], inst.mesh.positions[i + 2]]);
        pos[i] = p[0]; pos[i + 1] = p[1]; pos[i + 2] = p[2];
      }
      const idx = Uint32Array.from(inst.mesh.indices);
      if (G.det3(at) < 0) for (let i = 0; i < idx.length; i += 3) { const t = idx[i + 1]; idx[i + 1] = idx[i + 2]; idx[i + 2] = t; }
      const mesh = new Mesh({ numProp: 3, vertProperties: pos, triVerts: idx });
      mesh.merge();
      const m = keep(new Manifold(mesh));
      const st = m.status();
      if (st !== 'NoError' && st !== 0) throw new Error(`“${inst.node.name}” is not a closed solid (${st})`);
      return m;
    };
    const build = (x) => {
      if (x.inst) return leaf(x);
      const parts = x.parts.map(({ present, got }) => {
        const ms = got.map(build).filter(Boolean);
        return { present, m: ms.length > 1 ? keep(Manifold.union(ms)) : ms[0] || null };
      });
      const others = x.others.map(build).filter(Boolean);
      if (x.type === 'difference') {
        // the base is the first child in the model, even when it makes nothing
        const b = parts.findIndex((y) => y.present);
        if (b < 0 || !parts[b].m) return null;
        const rest = parts.slice(b + 1).map((y) => y.m).filter(Boolean);
        return rest.length ? keep(parts[b].m.subtract(keep(Manifold.union(rest)))) : parts[b].m;
      }
      const some = parts.map((y) => y.m).filter(Boolean).concat(others);
      if (!some.length) return null;
      if (x.type === 'intersection') return some.reduce((a, b) => keep(a.intersect(b)));
      return some.length === 1 ? some[0] : keep(Manifold.union(some));
    };
    let res;
    try {
      const m = build(tree);
      if (m) {
        const r = m.getMesh();
        const n = r.numProp;
        const positions = new Float32Array((r.vertProperties.length / n) * 3);
        for (let i = 0, j = 0; i < r.vertProperties.length; i += n, j += 3) {
          positions[j] = r.vertProperties[i]; positions[j + 1] = r.vertProperties[i + 1]; positions[j + 2] = r.vertProperties[i + 2];
        }
        res = { mesh: { positions, indices: Array.from(r.triVerts) } };
      } else {
        res = { mesh: null };
      }
    } catch (e) {
      res = { error: String(e.message || e) };
    } finally {
      for (const m of made) { try { m.delete(); } catch { /* already freed */ } }
    }
    if (cache) { cache.computed++; cache.set(tree.key, res); }
    out.set(root, res.error ? res : { ...res, frame, members });
  }
  return out;
}
