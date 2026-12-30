// STL rebuild (v005.0): pieces that are in the model already. Two pieces are the same when
// they have the same place, size and form and do the same thing (both solid, or both cut
// from the same object), however they are written. No DOM.

import * as G from './geometry.js';

/** What a piece is, where it is: box, volume, middle, and how its volume is spread. */
function print(i) {
  if (i.placeholder) return { text: JSON.stringify([i.node.type, i.node.library, i.node.module, i.node.name && i.node.type !== 'libcall' ? i.node.name : '', i.node.args]), at: i.world };
  const P = i.mesh.positions, I = i.mesh.indices, V = [], lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < P.length; k += 3) { const v = G.applyPoint(i.world, [P[k], P[k + 1], P[k + 2]]); V.push(v); v.forEach((x, q) => { lo[q] = Math.min(lo[q], x); hi[q] = Math.max(hi[q], x); }); }
  const o = lo.map((x, q) => (x + hi[q]) / 2), n = I ? I.length : V.length, m = [0, 0, 0], s = [0, 0, 0, 0, 0, 0];
  let vol = 0;
  for (let k = 0; k < n; k += 3) {
    const [a, b, c] = [0, 1, 2].map((q) => V[I ? I[k + q] : k + q].map((x, w) => x - o[w]));
    const d = (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6;
    vol += d;
    for (let q = 0; q < 3; q++) m[q] += (d * (a[q] + b[q] + c[q])) / 4;
    [[0, 0], [1, 1], [2, 2], [0, 1], [1, 2], [2, 0]].forEach(([x, y], w) => { s[w] += (d * ((a[x] + b[x] + c[x]) * (a[y] + b[y] + c[y]) + a[x] * a[y] + b[x] * b[y] + c[x] * c[y])) / 20; });
  }
  const v = vol || 1;
  return { box: [...lo, ...hi], vol: Math.abs(vol), m: m.map((x) => x / v), s: s.map((x) => x / v), size: Math.max(...hi.map((x, q) => x - lo[q])) };
}

const near = (a, b, tol) => a.every((v, k) => Math.abs(v - b[k]) <= tol);

function same(a, b) {
  if (a.text || b.text) return a.text === b.text && near(a.at, b.at, 1e-3);
  return near(a.box, b.box, 0.02) && Math.abs(a.vol - b.vol) <= 0.003 * a.vol + 1e-6 && near(a.m, b.m, 0.02) && near(a.s, b.s, 0.003 * a.size * a.size + 1e-3);
}

/** The boolean a piece counts in: a cut made before a solid, or a solid inside one, is another matter. */
function within(i) {
  for (let u = i.up; u; u = u.up) if (u.node.type === 'difference' || u.node.type === 'intersection') return u.node.id;
  return null;
}

/**
 * `scene`: the evaluated project with the new pieces in it, `isNew(node)`. Returns
 * Map(id of a new piece → { node: the older one, all: every copy of it is there already }).
 */
export function twice(scene, isNew) {
  const out = new Map(), seen = new Map(), read = new Map();
  const of = (i) => { if (!read.has(i)) read.set(i, print(i)); return read.get(i); };
  const mine = scene.instances.filter((i) => i.mesh && i.visible && i.node.modifier !== '%' && i.role !== 'part');
  const old = mine.filter((i) => !isNew(i.node));
  for (const i of mine) {
    if (!isNew(i.node)) continue;
    const place = within(i), id = i.node.id;
    const hit = old.find((o) => o.node.id !== id && o.role === i.role && within(o) === place && same(of(i), of(o)));
    const x = seen.get(id) || seen.set(id, { n: 0, hits: 0, node: null }).get(id);
    x.n++;
    if (hit) { x.hits++; x.node ||= hit.node; }
    old.push(i);
  }
  for (const [id, x] of seen) if (x.hits) out.set(id, { node: x.node, all: x.hits === x.n });
  return out;
}
