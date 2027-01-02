// Rebuilding an imported STL with primitives (v005.0): from a surface clicked on the
// template to the object that makes it — cube, cylinder, regular prism, and the rounded
// ones of rounded.scad (rcube, rcylinder, fillet, round_edge). No drawing, no DOM.
//
// A proposal: { shape, cut, size…, R: rotation (3 directions), at: centre, numbers:
//   [{ label, measured, value }], notes: [text] }

import * as G from './geometry.js';
import * as M from './model.js';
import { DEFAULT_RES } from './curves.js';
import { num, parse } from './expr.js';
import { add, cross, dot, inside, len, mul, planeAxes, shoot, sub, unit } from './recognise.js';

const DEG = Math.PI / 180;
const CLEAR = 1;     // a cut goes this much beyond the faces it opens on
const NEAR = 0.02;   // a measure is rounded to the step only when that moves it less than this
const tidy = (v, d = 3) => +v.toFixed(d) + 0;

/** The value meant by a measure: a multiple of `step` when there is one near, else 0.01. */
export function snapValue(v, step = 0.1, near = NEAR) {
  if (!step) return tidy(v);
  for (const s of [step, 0.05, 0.01]) {
    if (s > step) continue;
    const q = Math.round(v / s) * s;
    if (Math.abs(q - v) <= near) return tidy(q);
  }
  return tidy(v, 2);
}

/** On a rough file more than NEAR: its points are that uncertain. */
export const snapper = (R, step) => (v) => snapValue(v, step, Math.max(NEAR, 3 * R.tol));

/** A direction that is (nearly) an axis of the world becomes that axis. */
export const straight = (d, tol = 0.1) => {
  const k = [0, 1, 2].find((i) => Math.abs(d[i]) > Math.cos(tol * DEG));
  if (k === undefined) return d;
  const o = [0, 0, 0]; o[k] = Math.sign(d[k]);
  return o;
};
export const worldAxis = (d) => [0, 1, 2].find((i) => Math.abs(d[i]) > 1 - 1e-9) ?? -1;


// ---------------------------------------------------------------- flat face → cube

/** The main direction of a flat face: the one most of its straight border follows. */
function faceAxes(R, s) {
  const n = straight(s.n), own = new Set(s.tris), [u, v] = planeAxes(n), dirs = [];
  for (const t of s.tris) for (let k = 0; k < 3; k++) {
    if (own.has(R.near[t * 3 + k])) continue;
    const w = sub(R.V[R.T[t][(k + 1) % 3]], R.V[R.T[t][k]]), l = len(w);
    if (l < 1e-6) continue;
    let a = Math.atan2(dot(w, v), dot(w, u)) / DEG;
    a = ((a % 90) + 90) % 90;
    dirs.push([a, l]);
  }
  const near = (a, b) => { const d = Math.abs(a - b); return Math.min(d, 90 - d); };
  let best = 0, most = -1;
  for (const [a] of dirs.length > 400 ? [...dirs].sort((x, y) => y[1] - x[1]).slice(0, 400) : dirs) {
    const l = dirs.reduce((q, [b, w]) => q + (near(a, b) < 0.5 ? w : 0), 0);
    if (l > most * (1 + 1e-9)) { most = l; best = a; }
  }
  // the axes of the world win when they do about as well
  const flat = dirs.reduce((q, [b, w]) => q + (near(0, b) < 0.5 ? w : 0), 0);
  if (flat > most * 0.8) best = 0;
  const x = straight(add(mul(u, Math.cos(best * DEG)), v, Math.sin(best * DEG)));
  return [x, straight(cross(n, x)), n];
}

const reach = (R, s, d) => {
  let lo = Infinity, hi = -Infinity;
  for (const t of s.tris) for (const i of R.T[t]) { const h = dot(R.V[i], d); lo = Math.min(lo, h); hi = Math.max(hi, h); }
  return [lo, hi];
};

/** A few points well inside a flat face, the largest triangles first: [[point, weight]]. */
const spots = (R, s, n = 9) => [...s.tris].sort((a, b) => R.A[b] - R.A[a]).slice(0, n)
  .map((t) => [mul(add(add(R.V[R.T[t][0]], R.V[R.T[t][1]]), R.V[R.T[t][2]]), 1 / 3), R.A[t]]);

/** The distance found most often (by weight). */
function common(list) {
  let best = null, most = -1;
  for (const [d] of list) { const w = list.reduce((q, [e, x]) => q + (Math.abs(e - d) < 0.02 ? x : 0), 0); if (w > most) { most = w; best = d; } }
  return best;
}

/** Most of the border of a face rises from it: the floor (or a side) of a pocket. */
export function looksCut(s) {
  let l = 0, up = 0;
  for (const g of s.edges.values()) { l += g.l; up += Math.max(0, g.rise); }
  return up > l * 0.5;
}

/**
 * A box from flat faces: the first gives its directions, its outline and (through the
 * material, or up to the rim of a pocket) its height; each further one sets the side it
 * is on. `cut`: a pocket.
 */
export function boxFrom(R, faces, cut, step = 0.1) {
  const snap = snapper(R, step);
  const F = faces[0], ax = faceAxes(R, F), n = ax[2];
  const lo = [0, 0, 0], hi = [0, 0, 0], notes = [];
  for (const k of [0, 1]) [lo[k], hi[k]] = reach(R, F, ax[k]);
  // a rounding along the border: the face ends before the solid does
  for (const s of R.surfaces) {
    if (s.kind !== 'round' || s.full || s.hole !== cut || !joined(R, F, s)) continue;
    for (const k of [0, 1]) {
      if (Math.abs(dot(s.axis, ax[1 - k])) < 0.999) continue;
      const c = dot(s.c, ax[k]), mid = (lo[k] + hi[k]) / 2;
      if (c > mid) hi[k] = Math.max(hi[k], c + s.r); else lo[k] = Math.min(lo[k], c - s.r);
    }
  }
  const area = F.area / ((hi[0] - lo[0]) * (hi[1] - lo[1]) || 1); // (its own outline, before it goes on under others)
  const z = F.d * Math.sign(dot(F.n, n) || 1);
  if (cut) {
    // up to where the faces around it end
    const rims = [];
    F.edges.forEach((g, i) => { if (g.rise > 0) rims.push([reach(R, R.surfaces[i], n)[1], g.l]); });
    lo[2] = z; hi[2] = common(rims) ?? R.box.max.reduce((q, _, k) => Math.max(q, Math.abs(n[k]) * (n[k] > 0 ? R.box.max[k] : -R.box.min[k])), z + 1);
  } else {
    // through the material to the flat face on the other side (holes across it do not count)
    const far = new Map();
    let hit = false; // a flat face was found over there
    const look = (l) => l.map(([p, w]) => {
      const outs = shoot(R, add(p, n, -1e-3), mul(n, -1)).filter((x) => x.out);
      const f0 = outs.find((x) => { const s = R.surfaces[R.of[x.tri]]; return s && s.kind === 'flat' && dot(s.n, n) < -0.999; });
      if (f0) hit = true;
      const flat = f0 || outs[0];
      if (!flat) return null;
      if (!far.has(flat.t.toFixed(2))) far.set(flat.t.toFixed(2), R.surfaces[R.of[flat.tri]]);
      return [flat.t + 1e-3, w, !!f0];
    }).filter(Boolean);
    let deep = look(spots(R, F));
    if (!hit) { // (a hollow in the middle of the other side: nearer to the corners, then)
      const more = look([...F.tris].sort((a, b) => R.A[b] - R.A[a]).slice(0, 9).flatMap((t) => R.T[t].map((_, k) => [[0, 1, 2].reduce((q, j) => add(q, R.V[R.T[t][j]], j === k ? 0.92 : 0.04), [0, 0, 0]), R.A[t]]))).filter((x) => x[2]);
      if (more.length) deep = more;
    }
    const d = common(deep) ?? 1, O = far.get((d - 1e-3).toFixed(2));
    hi[2] = z; lo[2] = z - d;
    // where something stands on the face, the solid goes on under it, as its other side does
    if (O && O.kind === 'flat') {
      F.edges.forEach((g, i) => {
        const s = R.surfaces[i];
        if (g.rise < g.l * 0.5 && !(s.kind === 'round' && s.hole && F.near.has(i))) return;
        const m = unit(s.tris.reduce((x, t) => add(x, R.N[t], R.A[t]), [0, 0, 0]));
        for (const k of [0, 1]) {
          const q = dot(m, ax[k]), [a, b] = reach(R, O, ax[k]);
          const to = q > 0.6 ? a : q < -0.6 ? b : null, was = q > 0 ? lo[k] : hi[k], wide = hi[k] - lo[k];
          if (to === null || (q > 0 ? to >= was : to <= was) || Math.abs(to - was) > 0.5 * wide) continue;
          // (all of it in the material: not across a pocket further on)
          const e = [0.1, 0.5, 0.9], full = e.every((x) => e.every((y) => e.every((v) => inside(R, add(add(mul(ax[k], was + (to - was) * x), ax[1 - k], lo[1 - k] + (hi[1 - k] - lo[1 - k]) * y), n, z - d * v)))));
          if (!full) continue;
          if (q > 0) lo[k] = to; else hi[k] = to;
        }
      });
    }
  }
  // the other faces clicked set the side they are on
  for (const s of faces.slice(1)) {
    const k = [0, 1, 2].find((i) => Math.abs(dot(s.n, ax[i])) > 0.999);
    if (k === undefined) { notes.push('a face that is not square to the first one was left out'); continue; }
    const up = dot(s.n, ax[k]) > 0, h = s.d * (up ? 1 : -1);
    if (up !== cut) hi[k] = h; else lo[k] = h;
    if (lo[k] > hi[k]) [lo[k], hi[k]] = [hi[k], lo[k]];
  }
  const size0 = hi.map((v, k) => v - lo[k]);
  if (size0.some((v) => v < 1e-3)) return null;
  // the rounded edges, before anything is rounded to neat numbers
  const rounding = roundedEdges(R, ax, lo, hi, cut);
  const world = ax.every((d) => worldAxis(d) >= 0);
  const L = [], H = [], open = [];
  for (let k = 0; k < 3; k++) {
    // along the world's axes the faces take neat places; else the size does
    if (world) { L[k] = snap(lo[k]); H[k] = snap(hi[k]); } else {
      const s = snap(size0[k]), m = (lo[k] + hi[k]) / 2;
      L[k] = m - s / 2; H[k] = m + s / 2;
    }
  }
  const size = H.map((v, k) => tidy(v - L[k]));
  if (cut) {
    // open sides: the cut goes a little beyond
    for (let k = 0; k < 3; k++) for (const side of [0, 1]) {
      const a = (k + 1) % 3, b = (k + 2) % 3, h = side ? hi[k] + 0.05 : lo[k] - 0.05;
      let solid = false;
      for (const x of [0.12, 0.5, 0.88]) for (const y of [0.12, 0.5, 0.88]) {
        if (solid) break;
        const p = add(add(mul(ax[k], h), ax[a], lo[a] + (hi[a] - lo[a]) * x), ax[b], lo[b] + (hi[b] - lo[b]) * y);
        solid = inside(R, p);
      }
      if (!solid) { if (side) H[k] += CLEAR; else L[k] -= CLEAR; open.push([k, side]); }
    }
    if (open.length) notes.push(`${CLEAR} mm longer where it is open, for a clean cut`);
  }
  if (area < 0.75) notes.push(`the face fills ${Math.round(area * 100)}% of this rectangle`);
  return orient({
    shape: 'cube', cut, ax, lo: L, hi: H, rounding, notes,
    numbers: ['X', 'Y', 'Z'].map((_, k) => ({ k, label: '', measured: size0[k], value: size[k] })),
  });
}

const joined = (R, a, b) => a.near.has(R.surfaces.indexOf(b));

/** The box along the world's axes when it can be: sizes X, Y, Z in the usual order. */
function orient(b) {
  const w = b.ax.map(worldAxis);
  if (w.every((k) => k >= 0)) {
    const lo = [], hi = [], numbers = [], flip = [], from = [];
    b.ax.forEach((d, i) => {
      const k = w[i], neg = d[k] < 0;
      lo[k] = (neg ? -b.hi[i] : b.lo[i]) + 0; hi[k] = (neg ? -b.lo[i] : b.hi[i]) + 0; // (+ 0: no -0)
      numbers[k] = { ...b.numbers[i], label: 'XYZ'[k] };
      from[k] = i; flip[k] = neg;
    });
    const rounding = b.rounding && { ...b.rounding, edges: b.rounding.edges.map((e) => { const o = [0, 0, 0]; for (let k = 0; k < 3; k++) o[k] = e[from[k]] * (flip[k] ? -1 : 1) + 0; return o; }) };
    return { ...b, ax: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], lo, hi, numbers, rounding };
  }
  b.numbers.forEach((x, k) => { x.label = ['Length', 'Width', 'Height'][k]; });
  return b;
}

/** Which of the 12 edges of a box are rounded in the template: { r, edges, other } or null. */
function roundedEdges(R, ax, lo, hi, cut) {
  const found = [];
  for (const s of R.surfaces) {
    if (s.kind !== 'round' || s.full || s.sides || s.hole !== cut || s.span < 70 || s.span > 110) continue;
    const k = [0, 1, 2].find((i) => Math.abs(dot(s.axis, ax[i])) > 0.9995);
    if (k === undefined) continue;
    const a = (k + 1) % 3, b = (k + 2) % 3, tol = 0.03 + s.r * 0.01, e = [0, 0, 0];
    // the side its material turns away from
    const m = s.tris.reduce((x, t) => add(x, R.N[t], R.A[t]), [0, 0, 0]);
    let ok = true;
    for (const j of [a, b]) {
      const c = dot(s.c, ax[j]);
      e[j] = Math.sign(dot(m, ax[j])) * (cut ? -1 : 1);
      if (Math.abs((e[j] > 0 ? hi[j] - s.r : lo[j] + s.r) - c) >= tol) ok = false;
    }
    const [p, q] = reach(R, s, ax[k]);
    if (!ok || q < lo[k] + 1e-3 || p > hi[k] - 1e-3) continue;
    if (!found.some((f) => f.e.join() === e.join())) found.push({ e, r: s.r });
  }
  if (!found.length) return null;
  // rcube() has one radius: the one of most edges
  const alike = (f) => found.filter((x) => Math.abs(x.r - f.r) < 0.05);
  const main = found.reduce((x, f) => (alike(f).length > alike(x).length ? f : x), found[0]);
  const same = alike(main);
  return { r: same.reduce((s, f) => s + f.r, 0) / same.length, edges: same.map((f) => f.e), other: found.filter((f) => !same.includes(f)).map((f) => f.r) };
}

const FACE = [['left', 'right'], ['front', 'back'], ['bottom', 'top']];
const ALL = [];
for (let k = 0; k < 3; k++) for (const s of [-1, 1]) for (const t of [-1, 1]) { const e = [0, 0, 0]; e[(k + 1) % 3] = s; e[(k + 2) % 3] = t; ALL.push(e); }
const TOKENS = [['all', () => true], ...['x', 'y', 'z'].map((a, k) => [a, (e) => e[k] === 0]),
  ...[2, 1, 0].flatMap((k) => [1, 0].map((s) => [FACE[k][s], (e) => e[k] === (s ? 1 : -1)]))];

/** The shortest `edges` text of rcube() for a set of edges. */
export function edgesText(edges) {
  const want = new Set(edges.map((e) => e.join())), of = (f) => ALL.filter(f).map((e) => e.join());
  const covers = (list) => { const s = new Set(list.flatMap(([, f]) => of(f))); return s.size === want.size && [...s].every((x) => want.has(x)); };
  const fit = TOKENS.filter(([, f]) => of(f).every((x) => want.has(x)));
  for (const a of fit) if (covers([a])) return `"${a[0]}"`;
  for (const a of fit) for (const b of fit) if (covers([a, b])) return `["${a[0]}", "${b[0]}"]`;
  // the largest pieces first, then single edges
  const out = [], left = new Set(want);
  for (const [name, f] of fit) if (of(f).some((x) => left.has(x))) { out.push(name); of(f).forEach((x) => left.delete(x)); }
  for (const e of edges) if (left.has(e.join())) { const names = [2, 1, 0].filter((k) => e[k]).map((k) => FACE[k][e[k] > 0 ? 1 : 0]); out.push(names.join('-')); }
  return out.length === 1 ? `"${out[0]}"` : `[${out.map((x) => `"${x}"`).join(', ')}]`;
}

// ---------------------------------------------------------------- round wall → cylinder

/** The rounding at an end of a wall: > 0 rounded, < 0 a flare, 0 none; `end` 0 bottom, 1 top. */
function endRounding(R, s, end) {
  const dir = end ? 1 : -1, z = end ? s.hi : s.lo;
  let r = 0;
  for (const i of s.near) {
    const o = R.surfaces[i];
    if (o.form && o.form.kind === 'cone') continue; // a chamfer is not a rounding
    if (o.kind !== 'curved' && !(o.kind === 'flat' && o.area < 0.05 * s.area)) continue;
    // the ring next to the wall, followed while it stays coaxial with it
    const seen = new Set([i]), todo = [i];
    let far = 0, in_ = Infinity, out = 0;
    while (todo.length) {
      const q = R.surfaces[todo.pop()];
      for (const t of q.tris) for (const k of R.T[t]) {
        const w = sub(R.V[k], s.c), h = dot(w, s.axis), l = len(add(w, s.axis, -h));
        if ((h - z) * dir < -0.01) continue;
        far = Math.max(far, (h - z) * dir); in_ = Math.min(in_, l); out = Math.max(out, l);
      }
      for (const j of q.near) { const x = R.surfaces[j]; if (!seen.has(j) && x !== s && (x.kind === 'curved' || (x.kind === 'flat' && x.area < 0.05 * s.area))) { seen.add(j); todo.push(j); } }
    }
    if (far < 0.05) continue;
    const back = s.r - in_, on = out - s.r;
    if (back > 0.05 && Math.abs(back - far) < 0.06 * far + 0.02 && on < 0.02 + 0.01 * s.r) r = far;
    else if (on > 0.05 && Math.abs(on - far) < 0.06 * far + 0.02 && back < 0.02 + 0.01 * s.r) r = -far;
  }
  return r;
}

/** A cylinder (or a regular prism) from a round wall. */
export function cylinderFrom(R, s, cut = s.hole, step = 0.1) {
  const snap = snapper(R, step);
  const axis = straight(s.axis), w = worldAxis(axis), notes = [];
  const ends = [endRounding(R, s, 0), endRounding(R, s, 1)].map((v) => (s.sides ? 0 : v));
  let lo = s.lo - Math.abs(ends[0]), hi = s.hi + Math.abs(ends[1]);
  const c = s.c, h0 = hi - lo;
  const L = w >= 0 ? snap(lo) : lo, H = w >= 0 ? snap(hi) : lo + snap(h0);
  const h = tidy(H - L), d = snap(2 * s.r);
  // where the axis is: neat numbers square to it (a world axis), else as measured
  const at = w >= 0 ? c.map((v, k) => (k === w ? 0 : snap(v))) : c;
  const open = [false, false];
  lo = L; hi = H;
  if (cut) {
    const [u, v] = planeAxes(s.axis);
    for (const end of [0, 1]) {
      if (ends[end]) continue; // a flared end breaks through by itself
      const z = end ? s.hi + 0.05 : s.lo - 0.05;
      let solid = false;
      for (let k = 0; k < 12 && !solid; k++) {
        const a = (k * 30 + 7) * DEG, r = s.r * Math.cos(Math.PI / (s.sides || Math.max(8, (s.steps * 360) / s.span))) * 0.99 - 0.02;
        solid = inside(R, add(add(add(s.c, s.axis, z), u, r * Math.cos(a)), v, r * Math.sin(a)));
      }
      open[end] = !solid;
    }
    if (open[0]) lo -= CLEAR;
    if (open[1]) hi += CLEAR;
    if (open[0] || open[1]) notes.push(`${CLEAR} mm longer ${open[0] && open[1] ? 'at each end' : 'at the open end'}, for a clean cut`);
  }
  if (!s.full) notes.push(`${Math.round(s.span)}° of a circle in the STL${!cut && !s.sides ? ': for that part only, click the flat face at its end (Outline)' : ''}`);
  const numbers = [
    { label: s.sides ? 'Ø corners' : 'Ø', measured: 2 * s.r, value: d },
    ...(s.sides && s.sides % 2 === 0 ? [{ label: 'Across flats', measured: 2 * s.r * Math.cos(Math.PI / s.sides), value: tidy(d * Math.cos(Math.PI / s.sides), 2) }] : []),
    { label: cut ? 'Depth' : 'Height', measured: h0, value: h }];
  const at3 = add(at, axis, (lo + hi) / 2 - dot(at, axis));
  if (w >= 0) 'XYZ'.split('').forEach((a, k) => { if (k !== w) numbers.push({ label: a, measured: s.c[k], value: at[k] }); });
  // neat values for the roundings too; a prism turned so that its corners are where they were
  const rounding = ends.some(Boolean) ? ends.map((v) => Math.sign(v) * snap(Math.abs(v)) + 0) : null;
  let turn = 0;
  if (s.sides) { const [u, v] = planeAxes(s.axis), Q = basisFor(axis), p = add(mul(u, Math.cos(s.first)), v, Math.sin(s.first)); turn = Math.atan2(dot(p, Q[1]), dot(p, Q[0])) / DEG; const f = 360 / s.sides; turn = tidy(((turn % f) + f) % f, 2); if (Math.abs(turn - f) < 0.05) turn = 0; }
  return { shape: 'cylinder', cut, axis, at: at3, d, h: tidy(hi - lo), rounding, sides: s.sides, turn, notes, numbers, lo, hi };
}

// ---------------------------------------------------------------- a rounded edge or a fillet

/** fillet() for an inside corner, round_edge() for an outside one; null when it is neither. */
export function edgeFrom(R, s, step = 0.1) {
  if (s.kind !== 'round' || s.full || s.sides || s.span < 70 || s.span > 110) return null;
  const snap = snapper(R, step);
  const axis = straight(s.axis), w = worldAxis(axis);
  if (w < 0) return null;
  const [a, b] = [0, 1, 2].filter((k) => k !== w);
  // the middle of the rounding is along a diagonal
  const m = s.tris.reduce((x, t) => add(x, R.N[t], R.A[t]), [0, 0, 0]), k = s.hole ? 1 : -1;
  const q = [Math.sign(m[a]) * k, Math.sign(m[b]) * k], u = unit(m);
  if (Math.abs(Math.abs(u[a]) - Math.SQRT1_2) > 0.06) return null;
  const r = snap(s.r), L = snap(s.lo), H = snap(s.hi), at = [0, 0, 0];
  at[a] = snap(s.c[a] - q[0] * s.r); at[b] = snap(s.c[b] - q[1] * s.r); at[w] = tidy((L + H) / 2, 4);
  return {
    shape: s.hole ? 'fillet' : 'round_edge', cut: !s.hole, axisName: 'xyz'[w], q, r, l: tidy(H - L), at, notes: [],
    numbers: [{ label: 'Radius', measured: s.r, value: r }, { label: 'Length', measured: s.hi - s.lo, value: tidy(H - L) }],
  };
}

/** Two flat faces that look at each other: walls of a pocket, not sides of a solid. */
export function facing(R, a, b) {
  const mid = (s) => { let w = 0, c = [0, 0, 0]; for (const t of s.tris) for (const v of R.T[t]) { c = add(c, R.V[v], R.A[t]); w += R.A[t]; } return mul(c, 1 / (w || 1)); };
  return dot(a.n, mid(b)) > a.d + 1e-3 && dot(b.n, mid(a)) > b.d + 1e-3;
}

/** The round wall that ends at a flat face (the top of a boss, the floor of a hole), or null. */
export function wallOf(R, s) {
  if (s.kind !== 'flat') return null;
  let best = null;
  for (const i of s.edges.keys()) { const o = R.surfaces[i]; if (o.kind === 'round' && o.full && Math.abs(dot(o.axis, s.n)) > 0.9999 && (!best || o.r > best.r)) best = o; }
  if (!best) return null;
  let far = 0;
  for (const t of s.tris) for (const k of R.T[t]) { const w = sub(R.V[k], best.c); far = Math.max(far, len(add(w, best.axis, -dot(w, best.axis)))); }
  return far < best.r * 1.001 + 0.01 ? best : null; // the face is inside its circle
}

/** What a clicked surface can become, the likeliest first: ['cylinder', 'edge'], ['cube'], or []. */
export function kindsOf(R, s) {
  if (!s) return [];
  if (s.kind === 'flat') return ['cube'];
  if (s.kind !== 'round') return [];
  return edgeFrom(R, s) ? ['edge', 'cylinder'] : ['cylinder'];
}

// ---------------------------------------------------------------- proposal → object

/** Three directions with Z along `d` (as rotate() makes them for the world's axes). */
export function basisFor(d) {
  const k = worldAxis(d);
  if (k === 2) return d[2] > 0 ? [[1, 0, 0], [0, 1, 0], [0, 0, 1]] : [[1, 0, 0], [0, -1, 0], [0, 0, -1]];
  if (k === 0) return d[0] > 0 ? [[0, 0, -1], [0, 1, 0], [1, 0, 0]] : [[0, 0, 1], [0, 1, 0], [-1, 0, 0]]; // rotate([0, ±90, 0])
  if (k === 1) return d[1] > 0 ? [[1, 0, 0], [0, 0, -1], [0, 1, 0]] : [[1, 0, 0], [0, 0, 1], [0, -1, 0]]; // rotate([∓90, 0, 0])
  const x = unit([d[2] * d[0], d[2] * d[1], -(d[0] * d[0] + d[1] * d[1])]); // rotate([0, b, c])
  return [x, cross(d, x), d];
}

const matrix = (X, at) => [...X[0], 0, ...X[1], 0, ...X[2], 0, ...at, 1];

/** Where the object goes: rotation (degrees) and translation, as numbers. */
export function placement(pr) {
  let X, at = pr.at;
  if (pr.shape === 'cube') {
    X = pr.ax;
    at = [0, 1, 2].reduce((p, k) => add(p, X[k], (pr.lo[k] + pr.hi[k]) / 2), [0, 0, 0]);
  } else if (['cylinder', 'cone', 'sphere', 'torus'].includes(pr.shape)) {
    X = basisFor(pr.axis);
    if (pr.turn) { const c = Math.cos(pr.turn * DEG), s = Math.sin(pr.turn * DEG); X = [add(mul(X[0], c), X[1], s), add(mul(X[1], c), X[0], -s), X[2]]; }
  } else if (pr.shape === 'prism') {
    X = pr.X;
    at = add(add(mul(X[0], pr.zero[0]), X[1], pr.zero[1]), X[2], pr.lo);
  } else if (pr.shape === 'revolve') X = pr.X;
  else X = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  const r = G.eulerFromMatrix(matrix(X, [0, 0, 0])).map((v) => { const t = tidy(v, 3); return t === -180 ? 180 : t; });
  return { r, t: at.map((v) => tidy(v, 4)), world: matrix(X, at) };
}

/**
 * The node of a proposal. `lib(name)`: { file, like } of a module of the include files,
 * or null; `rounded`: use the rounded shapes for the roundings found; `name`: of the
 * profile of an outline (one with the same points is used again).
 */
export function nodeFrom(p, pr, { lib = () => null, rounded = true, name = 'Profile01' } = {}) {
  const { r, t } = placement(pr);
  const call = (module, args, name) => {
    const f = lib(module), n = M.makeNode(p, 'libcall');
    return Object.assign(n, { module, file: f.file, like: f.like, args, name });
  };
  let n;
  const v = (x) => String(tidy(x, 4));
  if (pr.shape === 'cube') {
    const size = pr.hi.map((h, k) => tidy(h - pr.lo[k], 4)), ro = pr.rounding;
    if (ro && rounded && lib('rcube')) {
      const e = edgesText(ro.edges);
      n = call('rcube', { size: `[${size.map(v).join(', ')}]`, rounding: v(snapValue(ro.r)), ...(e === '"all"' ? {} : { edges: e }), center: 'true' }, pr.cut ? 'Rounded pocket' : 'Rounded cube');
    } else { n = M.makeNode(p, 'cube'); n.size = size.map(num); if (pr.cut) n.name = pr.name || 'Pocket'; }
  } else if (pr.shape === 'cylinder') {
    if (pr.rounding && rounded && !pr.sides && lib('rcylinder')) {
      const [b, e] = pr.rounding, arg = b === e ? v(b) : `[${v(b)}, ${v(e)}]`;
      n = call('rcylinder', { h: v(pr.h), d: v(pr.d), rounding: arg, center: 'true' }, pr.cut ? 'Rounded hole' : 'Rounded cylinder');
    } else {
      n = M.makeNode(p, 'cylinder');
      // across flats: the size one means, with the way to the corners
      const d = pr.flats ? parse(`${tidy(pr.flats)} / cos(${tidy(180 / pr.sides, 4)})`) : num(pr.d);
      Object.assign(n, { h: num(pr.h), r: d, r1: d, r2: d, diameter: true });
      if (pr.cut) n.name = pr.sides ? (pr.sides === 6 ? 'Nut pocket' : 'Prism hole') : `Hole ${v(pr.d)}`;
      if (pr.sides) { n.regular = true; n.fn = num(pr.sides); if (!pr.cut) n.name = 'Regular prism'; }
    }
  } else if (pr.shape === 'cone') {
    n = Object.assign(M.makeNode(p, 'cylinder'), { h: num(pr.h), r: num(Math.max(pr.d1, pr.d2)), r1: num(pr.d1), r2: num(pr.d2), diameter: true, taper: true, name: pr.sink ? 'Countersink' : pr.cut ? 'Conical hole' : 'Cone' });
  } else if (pr.shape === 'sphere') {
    n = Object.assign(M.makeNode(p, 'sphere'), { r: num(pr.d), diameter: true });
    if (pr.cut) n.name = 'Round hollow';
  } else if (pr.shape === 'torus') {
    n = Object.assign(M.makeNode(p, 'torus'), { r: num(pr.R), r2: num(pr.r), name: pr.cut ? 'Round groove' : 'Ring' });
  } else if (pr.shape === 'prism' || pr.shape === 'revolve') {
    n = M.makeNode(p, pr.shape);
    delete n.points;
    n.profile = profileFor(p, pr, name);
    if (pr.shape === 'prism') { n.h = num(pr.h); n.center = false; }
    n.name = pr.name ? pr.name : pr.shape === 'revolve' ? 'Turned part' : pr.cut ? 'Cut outline' : 'Outline';
  } else {
    if (!lib(pr.shape)) return null;
    n = call(pr.shape, { l: v(pr.l), r: v(pr.r), axis: `"${pr.axisName}"`, q: `[${pr.q.join(', ')}]`, center: 'true' }, pr.shape === 'fillet' ? 'Fillet' : 'Rounded edge');
  }
  n.translate = t.map(num);
  n.rotate = r.map(num);
  return n;
}

// the ways an outline can lie: [row of the new first axis, of the second, in words]
const LIE = [[[1, 0], [0, 1], ''], [[-1, 0], [0, -1], 'turned by 180°'], [[-1, 0], [0, 1], 'mirrored'], [[1, 0], [0, -1], 'mirrored'],
  [[0, 1], [-1, 0], 'turned by 90°'], [[0, -1], [1, 0], 'turned by 90°'], [[0, 1], [1, 0], 'turned and mirrored'], [[0, -1], [-1, 0], 'turned and mirrored']];

/**
 * A profile of the project that has the outline of the prism `pr`, also turned or mirrored
 * (the prism is then turned over: no mirror() is needed), and up to `tol` off:
 * { profile, how, pr: the same prism in the axes of that profile }, or null.
 */
export function knownProfile(p, pr, tol = 0.051) {
  if (pr.shape !== 'prism') return null;
  const plain = (l) => l.every((q) => q[0].t === 'num' && q[1].t === 'num'), val = (l) => l.map((q) => [q[0].v, q[1].v, q[2] || '']);
  const round = (t) => (t ? parseFloat(String(t).replace(/^r/, '')) || String(t) : 0);
  const like = (a, b) => Math.abs(a[0] - b[0]) <= tol && Math.abs(a[1] - b[1]) <= tol && (round(a[2]) === round(b[2]) || Math.abs(round(a[2]) - round(b[2])) <= tol);
  /** The same loop, wherever it begins. */
  const loop = (a, b) => { const n = a.length; if (n !== b.length) return false; for (let s = 0; s < n; s++) { let i = 0; while (i < n && like(a[(i + s) % n], b[i])) i++; if (i === n) return true; } return false; };
  const known = (p.profiles || []).filter((x) => [x.points, ...(x.holes || []).map((h) => h.points)].every(plain)).map((x) => ({ x, out: val(x.points), holes: (x.holes || []).map((h) => val(h.points)) }));
  if (!known.length) return null;
  for (const [a, b, how] of LIE) {
    const flip = a[0] * b[1] - a[1] * b[0] < 0, turn = (l) => { const q = l.map((v) => { const u = pr.zero[0] + v[0], w = pr.zero[1] + v[1]; return [a[0] * u + a[1] * w, b[0] * u + b[1] * w, v[2] || '']; }); return flip ? q.reverse() : q; };
    const out = turn(pr.points), B = out, zero = [0, 1].map((k) => (how ? tidy(Math.min(...B.map((q) => q[k])), 4) : pr.zero[k])), from = (l) => l.map((q) => [q[0] - zero[0], q[1] - zero[1], q[2]]);
    const mine = from(out), holes = pr.holes.map((h) => from(turn(h)));
    const k = known.find((y) => loop(y.out, mine) && y.holes.length === holes.length && holes.every((h) => y.holes.some((q) => loop(q, h))));
    if (!k) continue;
    const back = (l) => l.map((q) => [q[0], q[1], ...(q[2] ? [q[2]] : [])]), ax = (m) => add(mul(pr.X[0], m[0]), pr.X[1], m[1]).map((v) => v + 0);
    return { profile: k.x, how, pr: { ...pr, X: [ax(a), ax(b), flip ? mul(pr.X[2], -1).map((v) => v + 0) : pr.X[2]], zero, lo: flip ? tidy(-(pr.lo + pr.h), 4) : pr.lo, hi: flip ? tidy(-pr.lo, 4) : pr.lo + pr.h, points: back(k.out), holes: k.holes.map(back) } };
  }
  return null;
}

/** The node of a proposal, then those of the countersinks that go with it: [[node, proposal]…]. */
export const nodesFrom = (p, pr, opts) => [knownProfile(p, pr)?.pr || pr, ...(pr.sinks || [])].map((x) => [nodeFrom(p, x, opts), x]);

/** The profile with these points already in the project, or null. */
export function sameProfile(p, pr) {
  const text = (l) => l.map((q) => [typeof q[0] === 'number' ? q[0] : q[0].v, typeof q[1] === 'number' ? q[1] : q[1].v, q[2] || ''].join()).join(' ');
  const all = (a, b) => [a, ...b].map(text).join('|'), want = all(pr.points, pr.holes);
  return (p.profiles || []).find((x) => [x.points, ...(x.holes || []).map((q) => q.points)].flat().every((q) => q[0].t === 'num' && q[1].t === 'num') && all(x.points, (x.holes || []).map((q) => q.points)) === want) || null;
}

function profileFor(p, pr, name) {
  const old = sameProfile(p, pr);
  if (old) return old.name;
  const list = (l) => l.map((q) => [num(q[0]), num(q[1]), ...(q[2] ? [q[2]] : [])]);
  const x = M.addProfile(p, M.validateProfileName(p, name) ? M.freeName(p, 'Profile', 2) : name, list(pr.points));
  if (pr.holes.length) x.holes = pr.holes.map((l) => ({ points: list(l) }));
  if (M.isCurved(x)) x.res = { ...(pr.res || DEFAULT_RES) };
  return x.name;
}

/** An STL drawn to be rebuilt over: % import(…), never part of the model. */
export const isTemplate = (n) => n.type === 'import' && n.modifier === '%';

/** The object at the top level that new pieces go with: the one of `id`, else the last. */
export function bodyOf(p, id = null) {
  const top = p.root.filter((n) => n.visible && !isTemplate(n) && n.modifier !== '%');
  const own = id != null ? M.pathTo(p, id)[0] : null;
  return top.find((n) => own && n.id === own.id) || top[top.length - 1] || null;
}

/** Points spread through the solid of a proposal, in the world. */
function samples(pr, n = 6) {
  const m = placement(pr).world, h = (a, b, i) => a + ((b - a) * (i + 0.5)) / n, out = [];
  if (pr.shape === 'torus') { for (let k = 0; k < 24; k++) for (const [x, z] of [[0, 0], [0.7, 0], [-0.7, 0], [0, 0.7], [0, -0.7]]) { const a = (k * 15 + 3) * DEG, l = pr.R + x * pr.r; out.push(G.applyPoint(m, [l * Math.cos(a), l * Math.sin(a), z * pr.r])); } return out; }
  const wide = pr.d ?? Math.max(pr.d1 || 0, pr.d2 || 0), half = pr.shape === 'cube' ? pr.hi.map((v, k) => (v - pr.lo[k]) / 2) : [wide / 2, wide / 2, (pr.shape === 'sphere' ? wide : pr.h) / 2];
  let lo = half.map((v) => -v), hi = half;
  if (pr.shape === 'prism') { lo = [0, 0, 0]; hi = [Math.max(...pr.points.map((q) => q[0])), Math.max(...pr.points.map((q) => q[1])), pr.h]; }
  if (pr.shape === 'revolve') { const r = Math.max(...pr.points.map((q) => q[0])); lo = [-r, -r, 0]; hi = [r, r, Math.max(...pr.points.map((q) => q[1]))]; }
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) out.push(G.applyPoint(m, [h(lo[0], hi[0], i), h(lo[1], hi[1], j), h(lo[2], hi[2], k)]));
  return out;
}

/**
 * Would the cuts already made take away material this solid is for (a lip inside a
 * pocket)? Then it is joined after them. `cuts`: things with inside(point).
 */
export function afterCuts(R, pr, cuts) {
  if (pr.cut || !cuts.length || !['cube', 'cylinder', 'prism', 'revolve', 'cone', 'sphere', 'torus'].includes(pr.shape)) return false;
  let lost = 0, all = 0;
  for (const q of samples(pr)) {
    const gone = cuts.some((c) => c.inside(q));
    if (!inside(R, q)) continue;
    all++;
    if (gone) lost++;
  }
  return lost > 0.02 * all;
}

/**
 * Put a node with the body: joined to its solids, or subtracted; `after`: joined to the
 * result of the cuts. Returns the body.
 */
export function place(p, node, body, cut, after = false) {
  if (!body) { p.root.push(node); return node; }
  if (cut) {
    if (body.type === 'difference') { body.children.push(node); return body; }
    const d = M.wrap(p, [body.id], 'difference');
    d.children.push(node);
    return d;
  }
  if (body.type !== 'difference' || after) {
    if (body.type === 'union') { body.children.push(node); return body; }
    const u = M.wrap(p, [body.id], 'union');
    u.children.push(node);
    return u;
  }
  const base = body.children.find(M.isOperand);
  if (!base) { body.children.unshift(node); return body; }
  if (base.type === 'union') base.children.push(node);
  else { const u = M.wrap(p, [base.id], 'union'); u.children.push(node); }
  return body;
}

/** The axes (a world matrix) of the list place() will put a node in. `worldOf`: of a node. */
export function frameFor(body, cut, worldOf, after = false) {
  if (!body) return G.identity();
  if (cut) return body.type === 'difference' ? worldOf(body) : G.identity();
  if (body.type === 'union') return worldOf(body);
  if (body.type !== 'difference' || after) return G.identity();
  const base = body.children.find(M.isOperand);
  return base && base.type === 'union' ? worldOf(base) : worldOf(body);
}

/** The place of `node` (given in the world) in the axes of its parent `world`. */
export function intoFrame(node, pr, world) {
  if (world.every((v, k) => Math.abs(v - G.identity()[k]) < 1e-9)) return;
  const m = G.multiply(G.invert(world), placement(pr).world);
  node.translate = [m[12], m[13], m[14]].map((v) => num(tidy(v, 4)));
  node.rotate = G.eulerFromMatrix(m).map((v) => num(tidy(v, 3)));
}

// ---------------------------------------------------------------- setting the template straight

/**
 * World matrices that move the template: turnDown, a face on the bed; turnAlong, a
 * direction along X or Y, the nearest; toOrigin, its box ({ min, max }) over the origin
 * ('centre') or with a corner there ('corner').
 */
export function turnDown(R, s) {
  const Q = G.rotationBetween(s.n, [0, 0, -1]);
  let low = Infinity;
  for (const v of new Set(R.T.flat())) low = Math.min(low, G.applyDir(Q, R.V[v])[2]);
  return G.multiply(G.translation([0, 0, -low]), Q);
}

/** The direction a surface gives for turnAlong(). */
export function directionOf(R, s) {
  if (s.kind === 'round') return s.axis;
  if (s.kind !== 'flat') return [0, 0, 1];
  return Math.abs(s.n[2]) > 0.7 ? faceAxes(R, s)[0] : s.n;
}

export function turnAlong(dir) {
  if (Math.hypot(dir[0], dir[1]) < 0.02) return null; // upright: nothing to turn about Z
  const a = Math.atan2(dir[1], dir[0]) / DEG;
  return G.rotationXYZ([0, 0, Math.round(a / 90) * 90 - a]);
}

export function toOrigin(box, how) {
  return G.translation([0, 1, 2].map((k) => (k === 2 || how === 'corner' ? -box.min[k] : -(box.min[k] + box.max[k]) / 2)));
}

/** The rotation and translation (numbers) of a node whose world matrix becomes `D` × what it is. */
export function moved(info, D) {
  const m = G.multiply(G.invert(info.parent), G.multiply(D, info.world));
  return { t: [m[12], m[13], m[14]].map((v) => tidy(v, 5)), r: G.eulerFromMatrix(m).map((v) => tidy(v, 5)) };
}
