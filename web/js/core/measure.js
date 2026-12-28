// Measuring (v004.3): what can be picked on a solid as drawn — corners, edges, rims and
// their centres, surfaces, round walls and their axes — and the shortest distance and the
// angle between two of them. Everything is in world coordinates; nothing here draws.
//
// A thing picked: { kind, … }
//   corner, point, centre   { p }                       (centre: also r, n)
//   edge                    { a, b }
//   rim                     { pts, c, n, r, full }      a circle or an arc, as drawn
//   axis                    { a, b, r }                 of a round wall, as long as the wall
//   surface                 { n, tris }                 flat
//   round                   { c, d, r, a, b, tris }     the wall of a cylinder
//   curved                  { tris }                    any other smooth surface

import * as G from './geometry.js';

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const mul = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
const unit = (a) => { const l = len(a); return l > 1e-300 ? mul(a, 1 / l) : [0, 0, 0]; };
const dist = (a, b) => len(sub(a, b));
const DEG = Math.PI / 180;
/** Angle between two unit vectors, exact for small ones too. */
const angleOf = (a, b) => Math.atan2(len(cross(a, b)), dot(a, b));

const SHARP = 25 * DEG;     // as the outlines drawn in the viewport
const TURN = 26 * DEG;      // the largest step of what still counts as a curve ($fn ≥ 14)
const FLAT = 0.05 * DEG;    // triangles of one plane
const STRAIGHT = 0.1 * DEG; // segments of one line

// ---------------------------------------------------------------- circles

/** The circle through three points: { c, n, r } or null. */
export function circle3(a, b, c) {
  const u = sub(b, a), v = sub(c, a), w = cross(u, v), w2 = dot(w, w);
  if (w2 < 1e-18 * Math.max(dot(u, u), dot(v, v)) ** 2 || w2 === 0) return null;
  const t = mul(add(mul(cross(w, u), dot(v, v)), cross(v, w), dot(u, u)), 1 / (2 * w2));
  return { c: add(a, t), n: unit(w), r: len(t) };
}

/**
 * Split a polyline into straight parts and arcs: [{ arc, from, to, c, n, r, full }], from
 * and to being indices of points. Closed: the last point repeats the first one.
 */
export function splitCurve(P, closed = false) {
  const n = P.length - 1, out = [];
  const turn = (i) => angleOf(unit(sub(P[i], P[i - 1])), unit(sub(P[i + 1], P[i])));
  const fit = (i, j) => circle3(P[i], P[Math.round((i + j) / 2)], P[j]);
  const on = (q, c) => {
    const v = sub(q, c.c);
    return Math.abs(dot(v, c.n)) < 1e-3 + c.r * 1e-4 && Math.abs(len(v) - c.r) < 1e-3 + c.r * 1e-4;
  };
  // the end of an arc cut in the middle of a segment: a little inside the circle
  const cutEnd = (q, near, c, step) => {
    const v = sub(q, c.c), sag = c.r - Math.sqrt(Math.max(0, c.r * c.r - step * step / 4));
    return Math.abs(dot(v, c.n)) < 1e-3 + c.r * 1e-4 && dist(q, near) < step && len(v) < c.r + 1e-3 && len(v) > c.r - sag - 1e-3;
  };
  const alike = (s, t) => s <= t * 1.5 + 1e-3 && t <= s * 1.5 + 1e-3;
  let i = 0;
  while (i < n) {
    let j = i + 2, c = null;
    if (j < n && turn(i + 1) < TURN && turn(i + 2) < TURN && alike(dist(P[i], P[i + 1]), dist(P[i + 1], P[j]))) {
      c = fit(i, j);
      while (c && j < n && turn(j) < TURN && on(P[j + 1], c)) {
        // the same step: a straight side that happens to end on the circle is not part of it
        const s = dist(P[j], P[j + 1]);
        if (!alike(s, dist(P[j - 1], P[j]))) break;
        j++;
        const better = fit(i, j);
        if (better && !(closed && j === n && i === 0)) c = better;
      }
    }
    if (c && j - i >= 3) {
      if (closed && i === 0 && j === n) c = circle3(P[0], P[Math.round(n / 3)], P[Math.round((2 * n) / 3)]) || c;
      const step = dist(P[i + 1], P[i + 2]);
      if (j < n && turn(j) < TURN && cutEnd(P[j + 1], P[j], c, step)) j++;
      const last = out[out.length - 1];
      if (last && !last.arc && last.to === i && last.to - last.from === 1 && turn(i) < TURN && cutEnd(P[last.from], P[i], c, step)) { i = last.from; out.pop(); }
      out.push({ arc: true, from: i, to: j, ...c, full: closed && i === 0 && j === n });
      i = j;
    } else {
      out.push({ arc: false, from: i, to: i + 1 });
      i++;
    }
  }
  return out;
}

// ---------------------------------------------------------------- a solid's corners, edges and surfaces

/** The mesh in world coordinates, with its corners and edges, and what `surfaceAt` needs. */
export function topology(mesh, world = G.identity()) {
  const flip = G.det3(world) < 0;
  const V = [], ids = new Map(), at = new Int32Array(mesh.positions.length / 3);
  for (let i = 0; i < at.length; i++) {
    const p = G.applyPoint(world, [mesh.positions[i * 3], mesh.positions[i * 3 + 1], mesh.positions[i * 3 + 2]]);
    const k = p.map((v) => Math.round(v * 1e4)).join();
    let id = ids.get(k);
    if (id === undefined) { id = V.length; V.push(p); ids.set(k, id); }
    at[i] = id;
  }
  const count = mesh.indices.length / 3;
  const T = new Array(count), N = new Array(count), A = new Float64Array(count);
  const sides = new Map(); // edge → the triangles on it
  const key = (a, b) => (a < b ? a * 67108864 + b : b * 67108864 + a);
  for (let t = 0; t < count; t++) {
    const v = [at[mesh.indices[t * 3]], at[mesh.indices[t * 3 + 1]], at[mesh.indices[t * 3 + 2]]];
    if (flip) v.reverse();
    T[t] = v;
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    const w = cross(sub(V[v[1]], V[v[0]]), sub(V[v[2]], V[v[0]]));
    const longest = Math.max(dist(V[v[0]], V[v[1]]), dist(V[v[1]], V[v[2]]), dist(V[v[2]], V[v[0]]));
    A[t] = len(w) / 2;
    N[t] = len(w) / longest > 2e-4 ? unit(w) : null; // a sliver: its own direction is noise
    for (let k = 0; k < 3; k++) {
      const e = key(v[k], v[(k + 1) % 3]);
      if (sides.has(e)) sides.get(e).push(t); else sides.set(e, [t]);
    }
  }
  // slivers look the way of the neighbour on their longest side
  for (let pass = 0, left = true; left && pass < 8; pass++) {
    left = false;
    for (let t = 0; t < count; t++) {
      if (N[t] !== null) continue;
      const v = T[t];
      const order = [0, 1, 2].sort((a, b) => dist(V[v[b]], V[v[(b + 1) % 3]]) - dist(V[v[a]], V[v[(a + 1) % 3]]));
      const other = sides.get(key(v[order[0]], v[(order[0] + 1) % 3])).find((x) => x !== t && N[x]);
      if (other !== undefined) N[t] = N[other]; else left = true;
    }
  }
  // flat patches: neighbours in the same plane
  const up = Int32Array.from({ length: count }, (_, i) => i);
  const root = (i) => { while (up[i] !== i) { up[i] = up[up[i]]; i = up[i]; } return i; };
  const lines = []; // sharp edges: [vertex, vertex]
  const smooth = [];
  for (const [e, ts] of sides) {
    const a = Math.floor(e / 67108864), b = e % 67108864;
    if (ts.length !== 2 || !N[ts[0]] || !N[ts[1]]) { if (ts.length === 1) lines.push([a, b]); continue; }
    const g = angleOf(N[ts[0]], N[ts[1]]);
    if (g < FLAT) up[root(ts[0])] = root(ts[1]);
    else if (g > SHARP) lines.push([a, b]);
    else smooth.push(ts);
  }
  const patches = new Map(); // patch id → { tris, n, area, near: neighbours over a smooth edge }
  for (let t = 0; t < count; t++) {
    if (!N[t]) continue;
    const r = root(t);
    if (!patches.has(r)) patches.set(r, { tris: [], n: N[t], area: 0, big: 0, near: new Set() });
    const x = patches.get(r);
    x.tris.push(t);
    x.area += A[t];
    if (A[t] > x.big) { x.big = A[t]; x.n = N[t]; }
  }
  for (const [s, t] of smooth) { const a = root(s), b = root(t); if (a !== b) { patches.get(a).near.add(b); patches.get(b).near.add(a); } }

  const topo = { V, T, N, patches, patchOf: (t) => root(t), corners: [], edges: [] };
  curves(topo, lines);
  return topo;
}

/** Chains of sharp edges → straight edges and rims; their ends are the corners. */
function curves(topo, lines) {
  const { V } = topo;
  const near = new Map(); // vertex → its lines
  lines.forEach((l, i) => { for (const v of l) { if (!near.has(v)) near.set(v, []); near.get(v).push(i); } });
  const other = (l, v) => (lines[l][0] === v ? lines[l][1] : lines[l][0]);
  const through = (v) => {
    const ls = near.get(v);
    if (ls.length !== 2) return false;
    return angleOf(unit(sub(V[v], V[other(ls[0], v)])), unit(sub(V[other(ls[1], v)], V[v]))) < TURN;
  };
  const used = new Set(), corners = new Set();
  const walk = (v, l) => {
    const out = [v];
    for (;;) {
      used.add(l);
      v = other(l, v);
      out.push(v);
      if (v === out[0] || !through(v)) return out;
      l = near.get(v).find((x) => x !== l);
      if (used.has(l)) return out;
    }
  };
  const chain = (vs) => {
    const closed = vs[0] === vs[vs.length - 1] && vs.length > 3 && through(vs[0]);
    // one point per change of direction
    const dirAt = (k) => unit(sub(V[vs[k + 1]], V[vs[k]]));
    const n = vs.length - 1;
    let keep = [];
    for (let k = 0; k <= n; k++) {
      if (!closed && (k === 0 || k === n)) { keep.push(vs[k]); continue; }
      if (closed && k === n) break;
      if (angleOf(dirAt((k - 1 + n) % n), dirAt(k % n)) > STRAIGHT) keep.push(vs[k]);
    }
    if (closed) {
      // start after the longest part, so that no arc is cut by the start
      let best = 0, bestL = -1;
      for (let k = 0; k < keep.length; k++) { const d = dist(V[keep[k]], V[keep[(k + 1) % keep.length]]); if (d > bestL * (1 + 1e-6)) { bestL = d; best = k; } }
      const s = (best + 1) % keep.length;
      keep = [...keep.slice(s), ...keep.slice(0, s)];
      keep.push(keep[0]);
    }
    const P = keep.map((v) => V[v]);
    for (const x of splitCurve(P, closed)) {
      if (x.arc) topo.edges.push({ kind: 'rim', pts: P.slice(x.from, x.to + 1), c: x.c, n: x.n, r: x.r, full: x.full });
      else topo.edges.push({ kind: 'edge', a: P[x.from], b: P[x.to] });
      if (!x.full) { corners.add(keep[x.from]); corners.add(keep[x.to]); }
    }
  };
  for (const [v, ls] of near) if (!through(v)) { corners.add(v); for (const l of ls) if (!used.has(l)) chain(walk(v, l)); }
  lines.forEach((l, i) => { if (!used.has(i)) chain(walk(l[0], i)); });
  topo.corners = [...corners].map((v) => ({ kind: 'corner', p: V[v] }));
}

const triangles = (topo, ids) => ids.flatMap((id) => topo.patches.get(id).tris).map((t) => topo.T[t].map((v) => topo.V[v]));

/** The surface a triangle belongs to: flat, the wall of a cylinder, or another smooth one. */
export function surfaceAt(topo, tri) {
  const id = topo.patchOf(tri), f = topo.patches.get(id);
  if (!f) return null;
  const flat = () => ({ kind: 'surface', n: f.n, tris: triangles(topo, [id]) });
  if (!f.near.size) return flat();
  for (const g of f.near) {
    const w = wall(topo, id, g);
    if (w) return w;
  }
  // a flat side that runs into roundings is much larger than their facets
  const areas = [...f.near].map((x) => topo.patches.get(x).area).sort((a, b) => a - b);
  if (f.area > 4 * areas[areas.length >> 1]) return flat();
  const seen = new Set([id]), todo = [id];
  while (todo.length) for (const x of topo.patches.get(todo.pop()).near) if (!seen.has(x) && topo.patches.get(x).area < 8 * f.area) { seen.add(x); todo.push(x); }
  return { kind: 'curved', tris: triangles(topo, [...seen]) };
}

/** The cylinder whose facets include patch `id` and its neighbour `g`, or null. */
function wall(topo, id, g) {
  const P = (x) => topo.patches.get(x);
  const d = unit(cross(P(id).n, P(g).n));
  // (a ring of a cone or a rounding drifts off by a fixed part of each turn)
  const slack = 3e-4 + 0.01 * angleOf(P(id).n, P(g).n);
  const square = (x) => Math.abs(dot(P(x).n, d)) < slack;
  if (!square(id) || !square(g)) return null;
  // hardly a turn: the flat beginning of a rounding, not a cylinder ($fn up to 1200)
  if (angleOf(P(id).n, P(g).n) < 0.3 * DEG) return null;
  const turn = (a, b) => dot(cross(P(a).n, P(b).n), d);
  const row = [id], seen = new Set(row);
  let closed = false;
  for (const side of [1, -1]) {
    let cur = id;
    for (;;) {
      let next = null;
      for (const x of P(cur).near) if (square(x) && turn(cur, x) * side > 0 && (!seen.has(x) || (x === id && row.length > 2 && side === 1))) { next = x; break; }
      if (next === null) break;
      if (next === id) { closed = true; break; }
      seen.add(next);
      if (side === 1) row.push(next); else row.unshift(next);
      cur = next;
    }
    if (closed) break;
  }
  if (row.length < 4) return null;
  // seen along the axis every facet is a segment: do they make an arc?
  const u = unit(P(id).n), v = cross(d, u);
  const span = (x) => {
    const t = cross(d, P(x).n);
    let lo = null, hi = null, a = Infinity, b = -Infinity;
    for (const tr of P(x).tris) for (const k of topo.T[tr]) {
      const q = topo.V[k], s = dot(q, t);
      if (s < a) { a = s; lo = q; }
      if (s > b) { b = s; hi = q; }
    }
    return [lo, hi].map((q) => [dot(q, u), dot(q, v), 0]);
  };
  const S = row.map(span);
  const fwd = dist(S[0][1], S[1][0]) <= dist(S[0][0], S[1][1]);
  const pts = [fwd ? S[0][0] : S[0][1], ...S.map((s) => (fwd ? s[1] : s[0]))];
  const k = row.indexOf(id);
  if (closed) { // start elsewhere than at the picked facet: nothing to do, the arc is the whole ring
    if (dist(pts[0], pts[pts.length - 1]) > 1e-2) closed = false;
  }
  const arc = splitCurve(pts, closed).find((x) => x.arc && x.from <= k && k < x.to);
  if (!arc) return null;
  const part = row.slice(arc.from, arc.to);
  if (part.length < 4) return null; // three facets of a rounding can pass for a wall
  // the facets must turn as much as the circle does along them
  for (let i = 1; i < part.length; i++) {
    const step = (dist(pts[arc.from + i - 1], pts[arc.from + i]) + dist(pts[arc.from + i], pts[arc.from + i + 1])) / 2;
    const want = 2 * Math.asin(Math.min(1, step / (2 * arc.r)));
    if (Math.abs(angleOf(P(part[i - 1]).n, P(part[i]).n) / want - 1) > 0.25) return null;
  }
  const reach = (list) => {
    let a = Infinity, b = -Infinity;
    for (const x of list) for (const tr of P(x).tris) for (const i of topo.T[tr]) { const s = dot(topo.V[i], d); a = Math.min(a, s); b = Math.max(b, s); }
    return [a, b];
  };
  // a sphere or a rounding: most facets have neighbours just like them the other way too
  const alike = (x) => [...P(x).near].filter((y) => !square(y) && Math.abs(P(y).area / P(x).area - 1) < 0.05).length > 1;
  if (part.filter(alike).length > part.length / 2) return null;
  const [a, b] = reach(part);
  const c0 = add(mul(u, arc.c[0]), v, arc.c[1]);
  return { kind: 'round', c: add(c0, d, (a + b) / 2), d, r: arc.r, a: add(c0, d, a), b: add(c0, d, b), full: arc.full, tris: triangles(topo, part) };
}

/** The centre of a rim; the axis of a round wall. */
export const centreOf = (f) => (f.kind === 'rim' ? { kind: 'centre', p: f.c, r: f.r, n: f.n } : { kind: 'axis', a: f.a, b: f.b, r: f.r });

// ---------------------------------------------------------------- shortest distance

const nearSeg = (p, a, b) => {
  const ab = sub(b, a), l = dot(ab, ab);
  return add(a, ab, l ? Math.max(0, Math.min(1, dot(sub(p, a), ab) / l)) : 0);
};

/** The point of triangle abc nearest to p (Ericson, Real-Time Collision Detection). */
export function nearTri(p, [a, b, c]) {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, ab, d1 / (d1 - d3));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, ac, d2 / (d2 - d6));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6)));
  const k = 1 / (va + vb + vc);
  return add(add(a, ab, vb * k), ac, vc * k);
}

function segSeg(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), clamp = (x) => Math.max(0, Math.min(1, x));
  let s, t;
  if (a < 1e-24) { s = 0; t = e < 1e-24 ? 0 : clamp(f / e); }
  else {
    const c = dot(d1, r);
    if (e < 1e-24) { t = 0; s = clamp(-c / a); }
    else {
      const b = dot(d1, d2), den = a * e - b * b;
      s = den > 1e-14 * a * e ? clamp((b * f - c * e) / den) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = clamp(-c / a); } else if (t > 1) { t = 1; s = clamp((b - c) / a); }
    }
  }
  return [add(p1, d1, s), add(p2, d2, t)];
}

/** Simple shapes: arrays of 1 (point), 2 (segment) or 3 (triangle) points. Returns the nearest pair. */
function nearPair(A, B) {
  if (A.length > B.length) return nearPair(B, A).reverse();
  if (A.length === 1) return [A[0], B.length === 1 ? B[0] : B.length === 2 ? nearSeg(A[0], B[0], B[1]) : nearTri(A[0], B)];
  if (A.length === 2 && B.length === 2) return segSeg(A[0], A[1], B[0], B[1]);
  let best = null, bd = Infinity;
  const take = (p, q) => { const d = dist(p, q); if (d < bd) { bd = d; best = [p, q]; } };
  const segTri = (a, b, T, swap) => {
    const put = (p, q) => (swap ? take(q, p) : take(p, q));
    const n = cross(sub(T[1], T[0]), sub(T[2], T[0])), da = dot(sub(a, T[0]), n), db = dot(sub(b, T[0]), n);
    if (da * db < 0) { const x = add(a, sub(b, a), da / (da - db)); put(x, nearTri(x, T)); }
    put(a, nearTri(a, T));
    put(b, nearTri(b, T));
    for (let k = 0; k < 3; k++) put(...segSeg(a, b, T[k], T[(k + 1) % 3]));
  };
  if (A.length === 2) segTri(A[0], A[1], B, false);
  else for (let k = 0; k < 3; k++) { segTri(A[k], A[(k + 1) % 3], B, false); segTri(B[k], B[(k + 1) % 3], A, true); }
  return best;
}

/** What a thing is made of. An axis is a line without ends. */
function simple(f) {
  if (f.p) return [[f.p]];
  if (f.kind === 'edge') return [[f.a, f.b]];
  if (f.kind === 'axis') { const d = unit(sub(f.b, f.a)), m = mul(add(f.a, f.b), 0.5); return [[add(m, d, -1e4), add(m, d, 1e4)]]; }
  if (f.kind === 'rim') return f.pts.slice(1).map((q, i) => [f.pts[i], q]);
  return f.tris;
}

const boxOf = (s) => {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (const p of s) for (let k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; }
  return { s, lo, hi };
};
const boxGap = (a, b) => {
  let g = 0;
  for (let k = 0; k < 3; k++) { const d = Math.max(0, a.lo[k] - b.hi[k], b.lo[k] - a.hi[k]); g += d * d; }
  return Math.sqrt(g);
};

/**
 * The shortest way between two things: [point of a, point of b]. `atA`, `atB`: where they
 * were clicked; when several places are as near (parallel faces), one by the clicks.
 */
export function shortest(a, b, atA = null, atB = null) {
  const A = simple(a).map(boxOf), B = simple(b).map(boxOf);
  let best = null, bd = Infinity;
  const search = (X, Y, swap, slack) => {
    const all = boxOf(Y.flatMap((y) => [y.lo, y.hi]));
    for (const x of X.length > 1 ? X.map((s) => [boxGap(s, all), s]).sort((p, q) => p[0] - q[0]).map((p) => p[1]) : X) {
      if (boxGap(x, all) >= bd - slack) continue;
      for (const y of Y) {
        if (boxGap(x, y) >= bd - slack) continue;
        const [p, q] = nearPair(x.s, y.s), d = dist(p, q);
        if (d < bd - slack) { bd = d; best = swap ? [q, p] : [p, q]; }
      }
    }
  };
  // from the clicked places first: they win when nothing is nearer
  if (atB) search([boxOf([atB])], A, true, 0);
  const viaB = best, dB = bd;
  if (atA) { best = null; bd = Infinity; search([boxOf([atA])], B, false, 0); if (dB < bd - 1e-9) { best = viaB; bd = dB; } }
  search(A, B, false, 1e-6);
  return best;
}

// ---------------------------------------------------------------- results

const direction = (f) => (f.kind === 'edge' || f.kind === 'axis' ? { line: unit(sub(f.b, f.a)), at: f.a } : f.kind === 'round' ? { line: f.d, at: f.c } : f.kind === 'surface' ? { plane: f.n, at: f.tris[0][0] } : null);

/**
 * The measure between two things: { p, q, distance, d: [x, y, z], planes: [xy, xz, yz],
 * angle (degrees, 0–90, or null), gap: { label, v } or null }.
 */
export function measureBetween(a, b, atA = null, atB = null) {
  const [p, q] = shortest(a, b, atA, atB);
  const d = sub(q, p).map(Math.abs);
  const A = direction(a), B = direction(b);
  let angle = null, gap = null;
  if (A && B) {
    const g = angleOf(A.line || A.plane, B.line || B.plane) / DEG, t = Math.min(g, 180 - g);
    angle = !!A.line === !!B.line ? t : 90 - t;
    if (angle < 0.01) {
      angle = 0;
      if (A.plane && B.plane) gap = { label: 'Between the planes', v: Math.abs(dot(sub(B.at, A.at), A.plane)) };
      else if (A.line && B.line) gap = { label: 'Between the lines', v: len(cross(sub(B.at, A.at), A.line)) };
      else { const pl = A.plane ? A : B, li = A.plane ? B : A; gap = { label: 'Line to plane', v: Math.abs(dot(sub(li.at, pl.at), pl.plane)) }; }
    }
  } else if ((A && b.p) || (B && a.p)) {
    const D = A || B, pt = a.p || b.p;
    gap = D.plane ? { label: 'To its plane', v: Math.abs(dot(sub(pt, D.at), D.plane)) } : { label: 'To its line', v: len(cross(sub(pt, D.at), D.line)) };
  }
  const distance = dist(p, q);
  // the same as the distance: not worth a line, except between parallel surfaces
  if (gap && Math.abs(gap.v - distance) < 5e-5 && !(A && A.plane && B && B.plane)) gap = null;
  return { p, q, distance, d, planes: [Math.hypot(d[0], d[1]), Math.hypot(d[0], d[2]), Math.hypot(d[1], d[2])], angle, gap };
}

const NAMES = { corner: 'Corner', point: 'Point', centre: 'Centre', edge: 'Edge', axis: 'Axis', surface: 'Surface', round: 'Round surface', curved: 'Curved surface' };
export const nameOf = (f) => (f.kind === 'rim' ? (f.full ? 'Rim' : 'Arc') : NAMES[f.kind]);

/** The numbers one thing has by itself: [[label, value, key]]. */
export function facts(f) {
  if (f.kind === 'edge') return [['Length', dist(f.a, f.b), 'length']];
  if (f.kind === 'rim' || f.kind === 'centre') return [['Diameter', f.r * 2, 'diameter'], ['Radius', f.r, 'radius']];
  if (f.kind === 'round' || f.kind === 'axis') return [['Diameter', f.r * 2, 'diameter'], ['Radius', f.r, 'radius'], ['Length', dist(f.a, f.b), 'length']];
  if (f.p) return ['X', 'Y', 'Z'].map((k, i) => [k, f.p[i], k.toLowerCase()]);
  return [];
}

/** Two rims of the same size on the same axis. */
const coaxial = (f, g) => f.kind === 'rim' && g.kind === 'rim' && Math.abs(f.r - g.r) < 1e-3 && len(cross(f.n, g.n)) < 1e-3 && len(cross(sub(f.c, g.c), f.n)) < 1e-3;
/** The rims of one hole at several depths: only the nearest (a right click offers them all). */
const oneDepth = (list) => list.filter((f, i) => !list.slice(0, i).some((g) => coaxial(f, g)));

/** Two picks of the same thing (the same edge of two parts that touch, …). */
export function sameThing(a, b) {
  if (a.kind !== b.kind) return false;
  const eq = (p, q) => dist(p, q) < 1e-3;
  if (a.p) return eq(a.p, b.p);
  if (a.kind === 'edge' || a.kind === 'axis') return (eq(a.a, b.a) && eq(a.b, b.b)) || (eq(a.a, b.b) && eq(a.b, b.a));
  if (a.kind === 'rim') return eq(a.c, b.c) && Math.abs(a.r - b.r) < 1e-3 && a.full === b.full && (a.full || (eq(a.pts[0], b.pts[0]) || eq(a.pts[0], b.pts[b.pts.length - 1])));
  return a.tris.length === b.tris.length && a.tris[0].every((p, i) => eq(p, b.tris[0][i]));
}

/**
 * What a click means. `near`: { corners, edges: [{ f, px }] } by distance on the screen,
 * `surface` and `point` under the pointer (or null). Returns the things to choose from:
 * none, one (picked), or several (in doubt: ask). `all`: everything around (right click).
 */
export function candidates({ corners, edges, surface, point }, filter = 'all', all = false) {
  const uniq = (list) => list.filter((f, i) => f && !list.slice(0, i).some((g) => g && sameThing(f, g)));
  const by = (list, px) => list.filter((x) => x.px <= px).sort((a, b) => a.px - b.px);
  const close = (list, d) => (list.length ? list.filter((x) => x.px < list[0].px + d).map((x) => x.f) : []);
  const C = by(corners, filter === 'all' && !all ? 8 : 14), E = by(edges, filter === 'all' && !all ? 6 : 14);
  const withCentre = (f) => (f.kind === 'rim' || f.kind === 'round' ? [centreOf(f), f] : [f]);
  if (filter === 'corner') return uniq(all ? C.map((x) => x.f) : close(C, 2));
  if (filter === 'edge') return uniq(all ? E.map((x) => x.f) : close(E, 2));
  if (filter === 'surface') return surface ? [surface] : [];
  if (filter === 'point') return point ? [point] : [];
  if (filter === 'centre') {
    const rims = E.filter((x) => x.f.kind === 'rim');
    const list = (all ? rims.map((x) => x.f) : oneDepth(close(rims, 2))).map(centreOf);
    return uniq([...list, ...((all || !list.length) && surface && surface.kind === 'round' ? [centreOf(surface)] : [])]);
  }
  if (all) return uniq([...C.map((x) => x.f), ...E.flatMap((x) => withCentre(x.f)), ...(surface ? withCentre(surface) : []), point]);
  if (C.length) return uniq(close(C, 3));
  if (E.length) {
    return uniq(oneDepth(close(E, 2.5)).flatMap(withCentre));
  }
  return surface ? withCentre(surface) : [];
}
