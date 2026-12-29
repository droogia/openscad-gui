// From a cone, a sphere or a ring clicked on the template to the object that makes it
// (v004.4): cylinder(d1, d2), sphere(), a torus; or the solid between the surface and its
// axis (a dome, a rounded end) as a revolved profile. Proposals: see rebuild.js.

import * as G from './geometry.js';
import { basisFor, cylinderFrom, placement, snapValue, snapper, straight, worldAxis } from './rebuild.js';
import { bakeAll } from './outline.js';
import { pointInPolygon } from './polygon2d.js';
import { add, dot, inside, len, mul, planeAxes, sub } from './recognise.js';

const DEG = Math.PI / 180;
const CLEAR = 1; // a cut goes this much beyond the face it opens on
const tidy = (v, d = 3) => +v.toFixed(d) + 0;
const places = (w, c, at) => (w < 0 ? [] : [...'XYZ'].map((a, k) => ({ label: a, measured: c[k], value: at[k], k })).filter((x) => x.k !== w));

/** A cone (or a part of one): cylinder(d1, d2). */
export function coneFrom(R, s, cut = s.form.hole, step = 0.1) {
  const f = s.form, snap = snapper(R, step), axis = straight(f.axis), w = worldAxis(axis), notes = [];
  let lo = w >= 0 ? snap(f.lo) : f.lo, hi = w >= 0 ? snap(f.hi) : f.lo + snap(f.hi - f.lo);
  // where it meets a round wall on the same axis it is as wide as that
  const meet = (r, h) => {
    for (const o of R.surfaces) {
      if (o.kind !== 'round' || !o.full || o.sides || Math.abs(o.r - r) > Math.min(0.06, 0.1 * r) || Math.abs(dot(o.axis, f.axis)) < 0.9995) continue;
      const q = sub(o.c, f.c), g = dot(o.axis, f.axis) > 0 ? 1 : -1;
      if (len(add(q, f.axis, -dot(q, f.axis))) < 0.08 && [o.lo, o.hi].some((v) => Math.abs(v * g - h) < 0.1)) return o.r;
    }
    return r;
  };
  let d1 = snap(2 * meet(f.r1, f.lo)), d2 = snap(2 * meet(f.r2, f.hi));
  const at0 = w >= 0 ? f.c.map((v, k) => (k === w ? 0 : snap(v))) : f.c, up = w === 2, h = tidy(hi - lo), wide = Math.max(f.r1, f.r2);
  const full = 2 * Math.atan(Math.abs(f.r2 - f.r1) / (f.hi - f.lo)) / DEG;
  const numbers = [{ label: up ? 'Ø bottom' : 'Ø start', measured: 2 * f.r1, value: d1 }, { label: up ? 'Ø top' : 'Ø end', measured: 2 * f.r2, value: d2 }, { label: cut ? 'Depth' : 'Height', measured: f.hi - f.lo, value: h },
    { label: 'Angle', measured: full, value: tidy(2 * Math.atan(Math.abs(d2 - d1) / 2 / (h || 1)) / DEG, 1) }, ...places(w, f.c, at0)];
  if (cut) {
    // its wide end, where it opens: a little beyond, along the same slope
    const end = f.r2 > f.r1 ? 1 : 0, [u, v] = planeAxes(f.axis), z = end ? f.hi + 0.05 : f.lo - 0.05;
    let solid = false;
    const past = (h, r) => { for (let k = 0; k < 12 && !solid; k++) { const a = (k * 30 + 7) * DEG; solid = inside(R, add(add(add(f.c, f.axis, h), u, r * Math.cos(a)), v, r * Math.sin(a))); } };
    past(z, wide * 0.97 - 0.02);
    // (and no wider than there is room: it can open into a hole)
    const slope = Math.abs(f.r2 - f.r1) / (f.hi - f.lo);
    for (const q of [0.3, 0.95]) past(end ? f.hi + q * CLEAR : f.lo - q * CLEAR, wide + slope * q * CLEAR - 0.03);
    if (!solid) {
      const more = (Math.abs(d2 - d1) / (h || 1)) * CLEAR;
      if (end) { hi += CLEAR; d2 = tidy(d2 + more); } else { lo -= CLEAR; d1 = tidy(d1 + more); }
      notes.push(`${CLEAR} mm longer at the wide end, for a clean cut`);
    }
  }
  if (!f.full) notes.push(`${Math.round(f.span)}° of a cone in the STL`);
  return { shape: 'cone', cut, axis, at: add(at0, axis, (lo + hi) / 2 - dot(at0, axis)), d1, d2, h: tidy(hi - lo), lo, hi, notes, numbers };
}

export function sphereFrom(R, s, cut = s.form.hole, step = 0.1) {
  const f = s.form, snap = snapper(R, step), d = snap(2 * f.r), at = f.c.map(snap);
  return { shape: 'sphere', cut, axis: [0, 0, 1], at, d, notes: [], numbers: [{ label: 'Ø', measured: 2 * f.r, value: d }, ...[...'XYZ'].map((a, k) => ({ label: a, measured: f.c[k], value: at[k] }))] };
}

/** The whole tube of a ring: a torus. Null when it would cross its own axis. */
export function ringFrom(R, s, cut = s.form.hole, step = 0.1) {
  const f = s.form, snap = snapper(R, step), axis = straight(f.axis), w = worldAxis(axis), big = snap(f.R), r = snap(f.r);
  if (big < r * 1.001) return null;
  const at0 = w >= 0 ? f.c.map((v, k) => (k === w ? 0 : snap(v))) : f.c, h = w >= 0 ? snap(f.h) : f.h;
  return { shape: 'torus', cut, axis, at: add(at0, axis, h - dot(at0, axis)), R: big, r, notes: [],
    numbers: [{ label: 'Ring Ø', measured: 2 * f.R, value: tidy(2 * big) }, { label: 'Tube Ø', measured: 2 * f.r, value: tidy(2 * r) }, { label: 'XYZ'[w] || 'Height', measured: f.h, value: tidy(h) }, ...places(w, f.c, at0)] };
}

/** An arc in a profile: corners with a radius, each at most a quarter of a turn. */
function arc(c, r, a0, a1) {
  const n = Math.max(1, Math.ceil(Math.abs(a1 - a0) / (90.5 * DEG))), q = (a1 - a0) / n, out = [], p = (a, k = r) => [c[0] + k * Math.cos(a), c[1] + k * Math.sin(a)];
  for (let i = 0; i < n; i++) { out.push(p(a0 + i * q)); const t = p(a0 + (i + 0.5) * q, r / Math.cos(q / 2)); out.push([t[0], t[1], `r${tidy(r - 1e-4, 4)}`]); }
  out.push(p(a1));
  return out;
}

/** The solid between a sphere or a ring and its axis, as high as the surface: a revolved profile, or null. */
export function domeFrom(R, s, cut = s.form.hole, step = 0.1) {
  const f = s.form, snap = snapper(R, step);
  let axis, c, lo, hi, r = snap(f.r), h, big, out; // out: the surface bulges away from the axis
  if (f.kind === 'sphere') {
    // its axis: square to the flat face, or along the round wall, it ends at
    const dirs = [...s.edges.keys()].map((i) => R.surfaces[i]).filter((o) => o.kind === 'flat' || (o.kind === 'round' && o.full)).sort((a, b) => b.area - a.area).map((o) => o.n || o.axis);
    for (const d0 of dirs.slice(0, 8)) {
      const k = [2, 0, 1].find((i) => Math.abs(d0[i]) > 0.5) ?? 0, d = d0[k] < 0 ? mul(d0, -1) : d0;
      let a = Infinity, b = -Infinity;
      for (const t of s.tris) for (const i of R.T[t]) { const z = dot(R.V[i], d); a = Math.min(a, z); b = Math.max(b, z); }
      if (Math.abs(2 * Math.PI * f.r * (b - a) - s.area) < 0.04 * s.area) { axis = d; lo = a; hi = b; break; }
    }
    if (!axis || hi - lo > 1.98 * f.r) return null;
    h = dot(f.c, axis); c = add(f.c, axis, -h); big = 0; out = true;
  } else {
    if (f.turn > 185) return null;
    ({ axis, c, lo, hi, h } = f); big = f.R;
    const m = [(f.rlo[0] + f.rlo[1] + f.rhi[0] + f.rhi[1]) / 4, (lo + hi) / 2];
    out = m[0] > big - 1e-3 * f.r;
    if (Math.abs(f.rlo[1] - f.rlo[0]) > 0.05 || Math.abs(f.rhi[1] - f.rhi[0]) > 0.05) return null; // it comes back to the same height
  }
  axis = straight(axis);
  const w = worldAxis(axis), at0 = w >= 0 ? c.map((v, k) => (k === w ? 0 : snap(v))) : c;
  // (the poles of a faceted sphere are cut off a little)
  if (!big) { if (h + f.r - hi < 0.01 * f.r) hi = h + f.r; if (lo - h + f.r < 0.01 * f.r) lo = h - f.r; }
  const m0 = [lo, hi], wide = (z) => big + (out ? 1 : -1) * Math.sqrt(Math.max(0, f.r * f.r - (z - h) ** 2)), near = big ? 0.02 : 0.03;
  const a = Math.max(0, snapValue(wide(lo), step, Math.max(near, 3 * R.tol))), b = Math.max(0, snapValue(wide(hi), step, Math.max(near, 3 * R.tol)));
  lo = snap(lo); hi = snap(hi);
  // its ends take neat places; the arc through them has the radius measured
  const top = hi - lo, chord = Math.hypot(b - a, top), g = (r = Math.max(r, chord / 2)) && Math.sqrt(Math.max(0, r * r - (chord * chord) / 4)) / chord;
  const [C] = [1, -1].map((q) => [(a + b) / 2 - q * g * top, top / 2 + q * g * (b - a)]).sort((p, q) => Math.hypot(p[0] - big, p[1] + m0[0] - h) - Math.hypot(q[0] - big, q[1] + m0[0] - h));
  const a0 = Math.atan2(-C[1], a - C[0]);
  let a1 = Math.atan2(top - C[1], b - C[0]);
  while (out && a1 < a0) a1 += 2 * Math.PI;
  while (!out && a1 > a0) a1 -= 2 * Math.PI;
  const line = arc(C, r, a0, a1);
  if (line.some((p) => p[0] < -1e-3 && !p[2])) return null;
  let pts = [...(line[0][0] > 1e-3 ? [[0, 0]] : []), ...line, ...(line[line.length - 1][0] > 1e-3 ? [[0, top]] : [])];
  pts = pts.map((p) => [Math.max(0, tidy(p[0])), tidy(p[1]), ...(p[2] ? [p[2]] : [])]);
  // points in the middle of a straight side are not needed
  pts = pts.filter((p, i) => { const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]; return p[2] || Math.abs((p[0] - a[0]) * (b[1] - p[1]) - (p[1] - a[1]) * (b[0] - p[0])) > 1e-6; });
  const rs = pts.map((p) => p[0]);
  return {
    shape: 'revolve', cut, X: basisFor(axis), at: add(at0, axis, lo - dot(at0, axis)), points: pts, holes: [], notes: [], name: cut ? 'Round hollow' : 'Dome',
    res: { step: 0.5, angle: tidy(Math.min(10, Math.max(2, (2 * Math.acos(1 - 0.01 / Math.max(r, 0.1))) / DEG)), 1) },
    numbers: [{ label: 'Radius', measured: f.r, value: r }, { label: cut ? 'Depth' : 'Height', measured: m0[1] - m0[0], value: tidy(top) }, { label: 'Largest Ø', measured: 2 * (out && h > m0[0] && h < m0[1] ? big + f.r : Math.max(...rs)), value: tidy(2 * Math.max(...bakeAll(pts).map((p) => p[0]))) }, ...places(w, c, at0)],
  };
}

/** How much of the piece is where it should be: a solid in the material, a cut in the air (0 … 1). */
export function sits(R, pr) {
  const m = placement(pr).world, q = [], n = 9, g = (r, i) => -r + (2 * r * (i + 0.5)) / n;
  if (pr.shape === 'sphere') { const r = pr.d / 2; for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) { const p = [g(r, i), g(r, j), g(r, k)]; if (len(p) < r * 0.97) q.push(p); } }
  else for (let k = 0; k < 12; k++) {
    const a = (k * 30 + 5) * DEG, put = (l, z) => q.push([l * Math.cos(a), l * Math.sin(a), z]);
    if (pr.shape === 'torus') for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) { const x = -0.95 + 0.475 * i, y = -0.95 + 0.475 * j; if (x * x + y * y < 0.92) put(pr.R + x * pr.r, y * pr.r); }
    if (pr.shape === 'revolve') { const P = bakeAll(pr.points), L = Math.max(...P.map((p) => p[0])), T = Math.max(...P.map((p) => p[1])); for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) { const p = [(L * (i + 0.5)) / 7, (T * (j + 0.5)) / 7]; if (pointInPolygon(p, P)) put(...p); } }
  }
  return q.length ? q.filter((p) => inside(R, G.applyPoint(m, p)) !== !!pr.cut).length / q.length : 0;
}

const MAKE = { cone: coneFrom, sphere: sphereFrom, ring: ringFrom, dome: domeFrom };

/** The proposal of a kind for a named curved surface (null: not possible). */
export function formFrom(R, s, kind, cut, step = 0.1) {
  const pr = MAKE[kind] ? MAKE[kind](R, s, cut, step) : null;
  if (pr && kind !== 'cone') {
    const ok = sits(R, pr);
    if (ok < 0.97) pr.notes.push(cut ? 'part of it is in the material of the STL: it would cut too much' : 'part of it is outside the STL: it would add too much');
  }
  return pr;
}

/** What a named curved surface can become, the best fitting first. */
export function formKinds(R, s, step = 0.1) {
  if (!s.form) return [];
  if (s.form.kind === 'cone') return ['cone'];
  return [s.form.kind, 'dome'].map((k) => { const pr = MAKE[k](R, s, s.form.hole, step); return pr && [k, sits(R, pr)]; }).filter(Boolean).sort((a, b) => (Math.abs(a[1] - b[1]) > 0.03 ? b[1] - a[1] : 0)).map(([k]) => k);
}

/** The round wall a rounding belongs to, when rcylinder() makes the two together; or null. */
export function wallWith(R, s, step = 0.1) {
  if (!s.form || s.form.kind !== 'ring') return null;
  for (const i of s.near) {
    const o = R.surfaces[i];
    if (o.kind === 'round' && o.full && !o.sides && Math.abs(dot(o.axis, s.form.axis)) > 0.9999 && cylinderFrom(R, o, o.hole, step).rounding) return o;
  }
  return null;
}

/** The countersinks of a round hole: [{ pr, s }]: cones that open from its ends. */
export function sinksOf(R, pr, step = 0.1) {
  if (!pr.cut || pr.shape !== 'cylinder' || (pr.sides && pr.sides < 7)) return [];
  const out = [], mid = (pr.lo + pr.hi) / 2;
  for (const s of R.surfaces) {
    const f = s.form;
    if (!f || f.kind !== 'cone' || !f.hole || !f.full || Math.abs(dot(f.axis, pr.axis)) < 0.9995) continue;
    const w = sub(f.c, pr.at), g = dot(f.axis, pr.axis) > 0 ? 1 : -1;
    if (len(add(w, pr.axis, -dot(w, pr.axis))) > 0.08 || Math.abs(2 * Math.min(f.r1, f.r2) - pr.d) > 0.12) continue;
    const [narrow, wide] = (f.r1 < f.r2 ? [f.lo, f.hi] : [f.hi, f.lo]).map((h) => h * g);
    if (narrow < pr.lo - 0.1 || narrow > pr.hi + 0.1 || Math.sign(wide - narrow) !== Math.sign(narrow - mid)) continue;
    out.push({ pr: coneFrom(R, s, true, step), s });
  }
  return out;
}

