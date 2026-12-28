// v004.2: the measure tool — what can be picked on a solid, distances and angles.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { num } from '../web/js/core/expr.js';
import * as M from '../web/js/core/model.js';
import * as G from '../web/js/core/geometry.js';
import { computeCsg } from '../web/js/core/csg.js';
import { topology, surfaceAt, centreOf, measureBetween, shortest, facts, candidates, splitCurve } from '../web/js/core/measure.js';

const close = (a, b, tol = 1e-3, what = '') => assert.ok(Math.abs(a - b) <= tol, `${what} ${a} ≠ ${b}`);

/** An 40×20×4 plate with a Ø6 through hole at x = 8 and a 10×10 notch at the +y side. */
async function plate() {
  const p = M.newProject();
  p.fn = num(60);
  const add = (type, set) => { const n = M.insert(p, M.makeNode(p, type)); set(n); return n.id; };
  const ids = [
    add('cube', (n) => { n.size = [num(40), num(20), num(4)]; }),
    add('cylinder', (n) => { n.r = num(3); n.translate = [num(8), num(0), num(0)]; }),
    add('cube', (n) => { n.size = [num(10), num(10), num(10)]; n.translate = [num(-8), num(8), num(0)]; }),
  ];
  M.wrap(p, ids, 'difference');
  const { default: Module } = await import('../web/vendor/manifold/manifold.js');
  const w = await Module();
  w.setup();
  const [r] = computeCsg(M.evaluateScene(p), w).values();
  return topology(r.mesh, r.frame);
}
/** The surface whose triangles include one facing `n` around point `at`. */
function face(t, n, at) {
  let best = null, bd = Infinity;
  t.T.forEach((v, i) => {
    if (!t.N[i] || t.N[i].reduce((s, x, k) => s + x * n[k], 0) < 0.99) return;
    const q = shortest({ kind: 'point', p: at }, { kind: 'surface', tris: [v.map((k) => t.V[k])] });
    const d = Math.hypot(...q[0].map((x, k) => x - q[1][k]));
    if (d < bd) { bd = d; best = i; }
  });
  return surfaceAt(t, best);
}

test('a cube: 8 corners, 12 edges, 6 surfaces', () => {
  const t = topology(G.cubeMesh([10, 20, 30], true));
  assert.equal(t.corners.length, 8);
  assert.equal(t.edges.length, 12);
  assert.ok(t.edges.every((e) => e.kind === 'edge'));
  assert.equal(new Set(t.T.map((_, i) => t.patchOf(i))).size, 6);
});

test('a cylinder: two rims, no corner, a round wall with its axis', () => {
  const t = topology(G.cylinderMesh(10, 4, 4, true, 48));
  assert.equal(t.corners.length, 0);
  assert.deepEqual(t.edges.map((e) => [e.kind, e.full]), [['rim', true], ['rim', true]]);
  for (const e of t.edges) { close(e.r, 4); close(Math.abs(centreOf(e).p[2]), 5); }
  const w = surfaceAt(t, t.N.findIndex((n) => Math.abs(n[2]) < 0.1));
  assert.equal(w.kind, 'round');
  close(w.r, 4);
  close(facts(w)[2][1], 10);
  assert.equal(w.tris.length, 96);
});

test('a sphere is a curved surface, not a cylinder', () => {
  const t = topology(G.sphereMesh(5, 40));
  for (let i = 0; i < t.T.length; i += 37) { const k = surfaceAt(t, i).kind; assert.ok(k !== 'round', `triangle ${i}: ${k}`); }
});

test('the corners and rims made by a cut', async () => {
  const t = await plate();
  assert.equal(t.corners.length, 16); // 8 of the plate, 8 of the notch
  const rims = t.edges.filter((e) => e.kind === 'rim');
  assert.equal(rims.length, 2);
  close(rims[0].r, 3);
  close(rims[0].c[0], 8);
  assert.equal(t.edges.filter((e) => e.kind === 'edge').length, 24);
  const hole = face(t, [-1, 0, 0], [11, 0, 0]);
  assert.equal(hole.kind, 'round');
  close(hole.r, 3);
});

test('a side that runs into a rounding: flat side, round corner, straight edges and arcs', () => {
  // a square with rounded corners, extruded
  const pts = [];
  for (const [cx, cy, a0] of [[7, 7, 0], [-7, 7, 90], [-7, -7, 180], [7, -7, 270]]) for (let k = 0; k <= 15; k++) { const a = ((a0 + k * 6) * Math.PI) / 180; pts.push([cx + 3 * Math.cos(a), cy + 3 * Math.sin(a)]); }
  const n = pts.length, positions = [], indices = [];
  for (const z of [0, 5]) for (const p of pts) positions.push(...p, z);
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; indices.push(i, j, n + j, i, n + j, n + i); if (i > 0 && i < n - 1) indices.push(0, i + 1, i, n, n + i, n + i + 1); }
  const t = topology({ positions, indices });
  assert.deepEqual([t.edges.filter((e) => e.kind === 'edge').length, t.edges.filter((e) => e.kind === 'rim' && !e.full).length], [8, 8]);
  for (const e of t.edges) if (e.kind === 'rim') close(e.r, 3); else close(facts(e)[0][1], 14);
  assert.equal(face(t, [1, 0, 0], [10, 0, 2]).kind, 'surface');
  const r = surfaceAt(t, t.N.findIndex((v) => v[0] > 0.6 && v[1] > 0.6));
  assert.equal(r.kind, 'round');
  close(r.r, 3);
});

test('surface to edge, hole to hole, corner to surface', async () => {
  const t = await plate();
  const left = face(t, [-1, 0, 0], [-20, 0, 0]);
  const e = t.edges.find((x) => x.kind === 'edge' && Math.abs(x.a[0] - 20) < 1e-3 && Math.abs(x.b[0] - 20) < 1e-3 && Math.abs(x.a[1] - x.b[1]) > 19);
  const m = measureBetween(left, e);
  close(m.distance, 40);
  close(m.d[0], 40);
  close(m.angle, 0);
  const axis = centreOf(face(t, [-1, 0, 0], [11, 0, 0]));
  close(measureBetween(axis, left).distance, 28, 1e-3, 'axis to side');
  const up = { kind: 'axis', a: [0, 5, 30], b: [0, 5, 40], r: 1 };
  const h = measureBetween(axis, up);
  close(h.distance, Math.hypot(8, 5), 1e-3, 'parallel axes: line to line, not end to end');
  const c = measureBetween({ kind: 'corner', p: [-3, 3, 2] }, { kind: 'corner', p: [0, 7, 14] });
  close(c.distance, 13);
  c.planes.forEach((v, k) => close(v, [5, Math.hypot(3, 12), Math.hypot(4, 12)][k]));
});

test('parallel surfaces that do not face each other: the distance and the gap differ', () => {
  const sq = (x, z) => ({ kind: 'surface', n: [0, 0, 1], tris: [[[x, 0, z], [x + 10, 0, z], [x + 10, 10, z]], [[x, 0, z], [x + 10, 10, z], [x, 10, z]]] });
  const far = measureBetween(sq(0, 0), sq(13, 4));
  close(far.distance, 5);
  close(far.gap.v, 4);
  const over = measureBetween(sq(0, 0), sq(5, 4), [7, 5, 0]);
  close(over.distance, 4);
  assert.deepEqual(over.p, [7, 5, 0], 'drawn where it was clicked');
  close(over.d[0] + over.d[1], 0);
});

test('angles: two surfaces, two edges, an edge and a surface', () => {
  const s = Math.sin(Math.PI / 3), c = 0.5;
  const flat = { kind: 'surface', n: [0, 0, 1], tris: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]] };
  const tilted = { kind: 'surface', n: [0, -s, c], tris: [[[0, 0, 0], [1, 0, 0], [0, c, s]]] };
  close(measureBetween(flat, tilted).angle, 60);
  const e = (d) => ({ kind: 'edge', a: [5, 5, 5], b: [5 + d[0], 5 + d[1], 5 + d[2]] });
  close(measureBetween(e([1, 0, 0]), e([-c, s, 0])).angle, 60);
  close(measureBetween(e([0, c, s]), flat).angle, 60);
  close(measureBetween(e([0, 0, 1]), flat).angle, 90);
});

test('the shortest distance agrees with a dense sampling', () => {
  let seed = 3;
  const rnd = () => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed / 0x7fffffff) * 10; };
  const pt = (o) => [rnd() + o, rnd(), rnd()];
  const at = (s, u, v) => s[0].map((_, k) => (s.length === 1 ? s[0][k] : s.length === 2 ? s[0][k] + (s[1][k] - s[0][k]) * u : s[0][k] + (s[1][k] - s[0][k]) * u * (1 - v) + (s[2][k] - s[0][k]) * u * v));
  const thing = (s) => (s.length === 1 ? { kind: 'corner', p: s[0] } : s.length === 2 ? { kind: 'edge', a: s[0], b: s[1] } : { kind: 'curved', tris: [s] });
  for (let i = 0; i < 90; i++) {
    const a = Array.from({ length: (i % 3) + 1 }, () => pt(0)), b = Array.from({ length: (Math.floor(i / 3) % 3) + 1 }, () => pt(i % 2 ? 0 : 7));
    const [p, q] = shortest(thing(a), thing(b));
    const d = Math.hypot(...p.map((v, k) => v - q[k]));
    let s = Infinity;
    for (let u = 0; u <= 1; u += 1 / 14) for (let v = 0; v <= 1; v += 1 / 14) for (let x = 0; x <= 1; x += 1 / 14) for (let y = 0; y <= 1; y += 1 / 14) { const P = at(a, u, v), Q = at(b, x, y); s = Math.min(s, Math.hypot(P[0] - Q[0], P[1] - Q[1], P[2] - Q[2])); }
    assert.ok(d <= s + 1e-9 && d > s - 1.2, `${i}: ${d} / ${s}`);
  }
});

test('in doubt: one clear thing is picked, equally near ones are offered', () => {
  const C = (x, px) => ({ f: { kind: 'corner', p: [x, 0, 0] }, px }), E = (x, px) => ({ f: { kind: 'edge', a: [x, 0, 0], b: [x, 9, 0] }, px });
  const S = { kind: 'surface', n: [0, 0, 1], tris: [[[0, 0, 0], [1, 0, 0], [0, 1, 0]]] };
  const rim = { kind: 'rim', pts: [], c: [0, 0, 0], n: [0, 0, 1], r: 2, full: true };
  const kinds = (...a) => candidates(...a).map((f) => f.kind).join();
  assert.equal(kinds({ corners: [C(0, 3)], edges: [E(0, 1), E(1, 2)], surface: S }), 'corner');
  assert.equal(kinds({ corners: [C(0, 3), C(1, 4)], edges: [], surface: S }), 'corner,corner');
  assert.equal(kinds({ corners: [C(0, 3), C(0, 3.1)], edges: [], surface: S }), 'corner', 'the same corner of two parts');
  assert.equal(kinds({ corners: [], edges: [E(0, 1), E(1, 5)], surface: S }), 'edge');
  assert.equal(kinds({ corners: [], edges: [E(0, 1), E(1, 2)], surface: S }), 'edge,edge');
  assert.equal(kinds({ corners: [], edges: [{ f: rim, px: 2 }], surface: S }), 'centre,rim');
  assert.equal(kinds({ corners: [], edges: [E(0, 9)], surface: S }), 'surface');
  assert.equal(kinds({ corners: [C(0, 3)], edges: [E(0, 1)], surface: S }, 'surface'), 'surface');
  assert.equal(kinds({ corners: [C(0, 3)], edges: [E(0, 9)], surface: S, point: { kind: 'point', p: [1, 1, 1] } }, 'all', true), 'corner,edge,surface,point');
});

test('an arc between two straight parts, and one cut in the middle of a segment', () => {
  const arc = (a0, a1, step) => { const o = []; for (let a = a0; a <= a1 + 1e-9; a += step) o.push([5 * Math.cos((a * Math.PI) / 180), 5 * Math.sin((a * Math.PI) / 180), 0]); return o; };
  const P = [[5, -20, 0], ...arc(0, 90, 6), [-20, 5, 0]];
  assert.deepEqual(splitCurve(P).map((x) => x.arc), [false, true, false]);
  const Q = arc(0, 90, 6);
  Q[0] = Q[0].map((v, k) => (v + Q[1][k]) / 2);
  Q[15] = Q[15].map((v, k) => (v + Q[14][k]) / 2);
  const s = splitCurve(Q);
  assert.equal(s.length, 1);
  close(s[0].r, 5);
});

test('a rounded cylinder (rcylinder): flat ends, curved roundings, a round wall only where it is one', () => {
  // the profile of h = 6, r = 6, rounding 2, turned
  const prof = [[0, -3]];
  for (let a = -90; a <= 0; a += 3) prof.push([4 + 2 * Math.cos((a * Math.PI) / 180), -1 + 2 * Math.sin((a * Math.PI) / 180)]);
  for (let a = 0; a <= 90; a += 3) prof.push([4 + 2 * Math.cos((a * Math.PI) / 180), 1 + 2 * Math.sin((a * Math.PI) / 180)]);
  prof.push([0, 3]);
  const N = 60, positions = [0, 0, -3], indices = [], ring = prof.slice(1, -1);
  for (const [r, z] of ring) for (let k = 0; k < N; k++) positions.push(r * Math.cos((k * 2 * Math.PI) / N), r * Math.sin((k * 2 * Math.PI) / N), z);
  const top = positions.length / 3, at = (i, k) => 1 + i * N + (k % N);
  positions.push(0, 0, 3);
  for (let k = 0; k < N; k++) {
    indices.push(0, at(0, k + 1), at(0, k), top, at(ring.length - 1, k), at(ring.length - 1, k + 1));
    for (let i = 0; i < ring.length - 1; i++) indices.push(at(i, k), at(i, k + 1), at(i + 1, k + 1), at(i, k), at(i + 1, k + 1), at(i + 1, k));
  }
  const t = topology({ positions, indices });
  for (let i = 0; i < t.T.length; i += 7) {
    const s = surfaceAt(t, i), z = t.T[i].map((v) => t.V[v][2]), n = t.N[i];
    if (!n) continue;
    if (Math.abs(n[2]) > 0.99999) assert.equal(s.kind, 'surface', `end, triangle ${i}`);
    else if (Math.min(...z) < -0.99 && Math.max(...z) > 0.99) { assert.equal(s.kind, 'round', `wall, triangle ${i}`); close(s.r, 6); }
    // (the first step of the rounding, 1.5° off the wall, may pass for it: same radius)
    else assert.ok(s.kind === 'curved' || (s.kind === 'round' && Math.abs(n[2]) < 0.03 && Math.abs(s.r - 6) < 0.01), `rounding, triangle ${i}: ${s.kind}`);
  }
});
