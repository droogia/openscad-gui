// The curved surfaces of an imported STL that have a name (v004.4): cones, spheres, rings
// (tori). Each is a surface of kind 'curved' with a `form`:
//   cone    { axis, c, lo, hi, r1, r2, hole, full, span }   r1 at lo, r2 at hi
//   sphere  { c, r, hole }
//   ring    { axis, c, R, h, r, lo, hi, rlo, rhi, turn, hole, full, span }
//             the tube: radius r around a circle of radius R at height h; rlo, rhi: how far
//             its ends are from the axis; turn: how much of the tube there is (degrees)
// c: the point of the axis at height 0; hole: the material is outside.

import { add, dot, eigen, fitCircle, len, mul, planeAxes, solve, sub } from './recognise.js';

const DEG = Math.PI / 180;

/** The sphere nearest to points (least squares): { c, r } or null. */
function fitSphere(P) {
  const m = mul(P.reduce((s, p) => add(s, p), [0, 0, 0]), 1 / P.length);
  const M = Array.from({ length: 4 }, () => [0, 0, 0, 0]), b = [0, 0, 0, 0];
  for (const p of P) {
    const q = sub(p, m), row = [...q, 1], z = dot(q, q);
    for (let i = 0; i < 4; i++) { for (let j = 0; j < 4; j++) M[i][j] += row[i] * row[j]; b[i] += row[i] * z; }
  }
  const s = solve(M, b);
  if (!s) return null;
  const c = [s[0] / 2, s[1] / 2, s[2] / 2], r2 = s[3] + dot(c, c);
  return r2 > 0 && Number.isFinite(r2) ? { c: add(c, m), r: Math.sqrt(r2) } : null;
}

/** The line l = a + k·h nearest to points [h, l]; null when it stands up. */
function fitLine(P) {
  const n = P.length, mh = P.reduce((s, p) => s + p[0], 0) / n, ml = P.reduce((s, p) => s + p[1], 0) / n;
  let hh = 0, hl = 0;
  for (const p of P) { hh += (p[0] - mh) ** 2; hl += (p[0] - mh) * (p[1] - ml); }
  return hh > 1e-9 ? { k: hl / hh, a: ml - (hl / hh) * mh } : null;
}

/**
 * Name the curved surfaces of J (the joined mesh) with `of` and `surfaces`; e: tolerance.
 * One made of several cones becomes several surfaces; the slivers at a border go with it.
 */
export function nameForms(J, of, surfaces, e) {
  const { V, T, N, A, H, near } = J;
  const angle = (a, b) => Math.acos(Math.max(-1, Math.min(1, dot(a, b))));

  const read = (s) => {
    if (s.tris.length < 8 || s.tris.length > 200000) return null;
    const ids = [...new Set(s.tris.flatMap((t) => T[t]))], P = ids.map((i) => V[i]), own = new Set(s.tris);
    // the largest turn between two of its facets: how far inside the true surface a cut corner can be
    let step = 0;
    for (const t of s.tris) for (let k = 0; k < 3; k++) { const u = near[t * 3 + k]; if (u > t && own.has(u) && H[t] > 8 * e && H[u] > 8 * e) step = Math.max(step, angle(N[t], N[u])); }
    const deep = (r) => 2 * r * (1 - Math.cos(Math.min(step, 40 * DEG) / 2));
    /** Do the points fit? offs: how far outside each is. */
    const fits = (offs, r, more = 0) => { const t = 4 * e + 0.0015 * r + more, d = deep(r) + t; let on = 0; for (const o of offs) { if (o > t || o < -d) return false; if (o > -t) on++; } return on > 0.6 * offs.length; };
    const outward = (from) => { let q = 0; for (const t of s.tris) { const v = from(mul(add(add(V[T[t][0]], V[T[t][1]]), V[T[t][2]]), 1 / 3)); q += A[t] * Math.sign(dot(v, N[t])); } return q; };

    // directions the axis can have
    const dirs = [], put = (d, c) => { if (len(d) > 0.5 && !dirs.some((x) => Math.abs(dot(x.d, d)) > 1 - 1e-9 && !x.c === !c)) dirs.push({ d: mul(d, 1 / len(d)), c }); };
    const w0 = s.tris.reduce((q, t) => q + A[t], 0) || 1, mean = mul(s.tris.reduce((q, t) => add(q, N[t], A[t]), [0, 0, 0]), 1 / w0), S = [0, 0, 0, 0, 0, 0];
    for (const t of s.tris) { const m = sub(N[t], mean); [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]].forEach(([i, j], k) => { S[k] += (A[t] / w0) * m[i] * m[j]; }); }
    const E = eigen(S);
    if (E[1].l > 1e-4) put(E[0].v);
    const by = new Set();
    for (const t of s.tris) for (let k = 0; k < 3; k++) { const u = near[t * 3 + k]; if (u >= 0 && of[u] >= 0 && !own.has(u)) by.add(of[u]); }
    for (const i of by) { const o = surfaces[i]; if (o.kind === 'round' && o.full) put(o.axis, o.c); }
    for (const i of by) { const o = surfaces[i]; if (o.kind === 'flat') put(o.n); if (dirs.length > 8) break; }
    if (dirs.length < 8) { const m = mul(P.reduce((q, p) => add(q, p), [0, 0, 0]), 1 / P.length), C = [0, 0, 0, 0, 0, 0]; for (const p of P) { const q = sub(p, m); [[0, 0], [0, 1], [0, 2], [1, 1], [1, 2], [2, 2]].forEach(([i, j], k) => { C[k] += q[i] * q[j]; }); } for (const x of eigen(C)) put(x.v); }

    /** Seen along d: the axis, and each point as [height, distance from it]. */
    const along = ({ d, c }) => {
      const k = [2, 0, 1].find((i) => Math.abs(d[i]) > 0.5) ?? 0;
      if (d[k] < 0) d = mul(d, -1);
      const [u, v] = planeAxes(d);
      if (!c) {
        // the ring of corners with the most points gives the centre
        const hs = P.map((p) => [dot(p, d), p]).sort((x, y) => x[0] - y[0]), w = 4 * e + 1e-3;
        let best = [], i = 0;
        for (let j = 0; j < hs.length; j++) { while (hs[j][0] - hs[i][0] > w) i++; if (j - i + 1 > best.length) best = hs.slice(i, j + 1); }
        const f = best.length > 4 && fitCircle(best.map(([, p]) => [dot(p, u), dot(p, v)]));
        if (!f) return null;
        c = add(mul(u, f.x), v, f.y);
      } else c = add(c, d, -dot(c, d));
      const Q = P.map((p) => { const w = sub(p, c), h = dot(w, d); return [h, len(add(w, d, -h))]; });
      const ang = P.map((p, j) => (Q[j][1] > 20 * e ? Math.atan2(dot(sub(p, c), v), dot(sub(p, c), u)) : null)).filter((x) => x !== null).sort((x, y) => x - y);
      if (ang.length < 6) return null;
      const lines = [];
      for (const a of ang) if (!lines.length || a - lines[lines.length - 1] > 0.4 * DEG) lines.push(a);
      const gaps = lines.map((x, j) => (j ? x - lines[j - 1] : x + 2 * Math.PI - lines[lines.length - 1])).sort((x, y) => x - y), gap = gaps[gaps.length - 1];
      const full = gap <= Math.max(gaps[Math.max(0, gaps.length - 2)] * 1.6, 1.2 * step) + 0.5 * DEG;
      return { axis: d, c, Q, full, span: full ? 360 : (2 * Math.PI - gap) / DEG, lo: Math.min(...Q.map((q) => q[0])), hi: Math.max(...Q.map((q) => q[0])) };
    };
    const from = (a) => (p) => { const w = sub(p, a.c); return add(w, a.axis, -dot(w, a.axis)); };

    const cone = (a, more = 0) => { // more: for a cone that is a little off (its circles not one above the other)
      let use = a.Q, f = null;
      for (let pass = 0; pass < 4; pass++) { // (the corners where something cuts it are a little inside)
        f = fitLine(use);
        if (!f) return null;
        const t = 4 * e + more + 0.0015 * Math.max(f.a + f.k * a.lo, f.a + f.k * a.hi), keep = use.filter((q) => q[1] - f.a - f.k * q[0] > -t);
        if (keep.length === use.length || keep.length < 6) break;
        use = keep;
      }
      const r1 = f.a + f.k * a.lo, r2 = f.a + f.k * a.hi, top = Math.max(r1, r2);
      if (Math.abs(f.k) < 0.01 || Math.abs(r1 - r2) < 8 * e + 12 * more || Math.min(r1, r2) < -0.02 - 4 * e - more || a.span < 170) return null;
      if (!fits(a.Q.map((q) => q[1] - f.a - f.k * q[0]), top, more)) return null;
      return { kind: 'cone', axis: a.axis, c: a.c, lo: a.lo, hi: a.hi, r1: Math.max(0, r1), r2: Math.max(0, r2), hole: outward(from(a)) < 0, full: a.full, span: a.span };
    };
    const ring = (a) => {
      // different corners of the section: at least four, on a circle
      const w = 6 * e + 2e-3, U = [];
      for (const q of a.Q) if (!U.some((x) => Math.abs(x[0] - q[0]) < w && Math.abs(x[1] - q[1]) < w)) { U.push(q); if (U.length > 400) return null; }
      if (U.length < 4 || a.span < 170) return null;
      const f = fitCircle(U);
      if (!f || f.r > 500 || f.y < 4 * e) return null;
      const offs = a.Q.map((q) => Math.hypot(q[0] - f.x, q[1] - f.y) - f.r), t = 4 * e + 0.002 * f.r;
      // (inside or outside: the facets of a groove are cut the other way round)
      if (offs.some((o) => Math.abs(o) > t + deep(f.y + f.r)) || offs.filter((o) => Math.abs(o) < t).length < 0.6 * offs.length) return null;
      const g = U.map((q) => Math.atan2(q[1] - f.y, q[0] - f.x)).sort((x, y) => x - y);
      let gap = g[0] + 2 * Math.PI - g[g.length - 1], small = Infinity;
      for (let i = 1; i < g.length; i++) { gap = Math.max(gap, g[i] - g[i - 1]); small = Math.min(small, g[i] - g[i - 1]); }
      const turn = gap < 2.5 * Math.max(small, 1 * DEG) ? 360 : (2 * Math.PI - gap) / DEG;
      if (turn < 25) return null;
      const at = (h) => { const l = U.filter((q) => Math.abs(q[0] - h) < 2 * w).map((q) => q[1]); return [Math.min(...l), Math.max(...l)]; };
      const tube = (p) => { const x = sub(p, a.c), h = dot(x, a.axis), r = add(x, a.axis, -h), l = len(r) || 1; return add(add(x, r, -f.y / l), a.axis, -f.x); };
      return { kind: 'ring', axis: a.axis, c: a.c, R: f.y, h: f.x, r: f.r, lo: a.lo, hi: a.hi, rlo: at(a.lo), rhi: at(a.hi), turn, hole: outward(tube) < 0, full: a.full, span: a.span };
    };

    const seen = dirs.map(along).filter(Boolean);
    for (const a of seen) { const c = cone(a); if (c) return { form: c }; }
    // corners not at its border: a strip between two edges has none, and could be anything
    const rim = new Set();
    for (const t of s.tris) for (let k = 0; k < 3; k++) if (!own.has(near[t * 3 + k])) { rim.add(T[t][k]); rim.add(T[t][(k + 1) % 3]); }
    const wide = ids.length - rim.size > 2;
    const size = len(sub(...[Math.max, Math.min].map((m) => [0, 1, 2].map((k) => P.reduce((q, p) => m(q, p[k]), P[0][k])))));
    let f = wide ? fitSphere(P) : null;
    if (f && size < 0.35 * f.r) f = null; // (a slightly bent patch)
    if (f) { const near1 = P.filter((p) => len(sub(p, f.c)) - f.r > -Math.max(4 * e, 0.15 * deep(f.r))); if (near1.length > 0.5 * P.length && near1.length < P.length) f = fitSphere(near1) || f; }
    if (f && f.r < 1000 && f.r > 8 * e && fits(P.map((p) => len(sub(p, f.c)) - f.r), f.r)) return { form: { kind: 'sphere', c: f.c, r: f.r, hole: outward((p) => sub(p, f.c)) < 0 } };
    if (wide) for (const a of seen) { const r = ring(a); if (r) return { form: r }; }
    for (const a of seen) { const c = a.full && cone(a, 0.06); if (c) return { form: c }; }
    // several cones, one after the other
    for (const a of seen) {
      const bands = new Map();
      for (const t of s.tris) { if (H[t] < 8 * e) continue; const k = Math.round(dot(N[t], a.axis) * 100); const q = [k, k - 1, k + 1].find((x) => bands.has(x)) ?? k; if (!bands.has(q)) bands.set(q, []); bands.get(q).push(t); }
      if (bands.size < 2 || bands.size > 6) continue;
      const parts = [...bands.values()];
      const left = s.tris.filter((t) => H[t] < 8 * e);
      if (left.length > 0.2 * s.tris.length) continue;
      for (const t of left) (parts.find((l) => [0, 1, 2].some((k) => l.includes(near[t * 3 + k]))) || parts[0]).push(t);
      return { parts };
    }
    return null;
  };

  const dropped = new Set();
  // a cone cut into strips, some read as flat faces, some as bits of a curve: one surface
  const SMOOTH = 35 * DEG, bit = (s) => s && (s.kind === 'curved' || (s.kind === 'flat' && s.tris.length <= 8)), done = new Set();
  for (let i = 0, n = surfaces.length; i < n; i++) {
    if (done.has(i) || !bit(surfaces[i])) continue;
    const group = [i];
    done.add(i);
    for (let j = 0; j < group.length; j++) for (const t of surfaces[group[j]].tris) for (let k = 0; k < 3; k++) {
      const u = near[t * 3 + k], o = u >= 0 ? of[u] : -1;
      if (o < 0 || done.has(o) || !bit(surfaces[o]) || angle(N[t], N[u]) > SMOOTH || (H[t] < 8 * e && H[u] < 8 * e)) continue;
      done.add(o); group.push(o);
    }
    if (group.length < 6) continue;
    const tris = group.flatMap((j) => surfaces[j].tris), area = group.reduce((q, j) => q + surfaces[j].area, 0);
    if (tris.length > 20000 || group.some((j) => surfaces[j].kind === 'flat' && surfaces[j].area > 0.25 * area)) continue;
    let g = null;
    try { g = read({ kind: 'curved', tris, area }); } catch { /* it is not */ }
    if (g?.form?.kind !== 'cone') continue;
    surfaces[i] = { kind: 'curved', tris, area };
    for (const j of group) if (j !== i) dropped.add(j);
    for (const t of tris) of[t] = i;
  }
  for (let i = 0, n = surfaces.length; i < n; i++) {
    if (dropped.has(i)) continue;
    const s = surfaces[i];
    if (s.kind !== 'curved') continue;
    let g = null;
    try { g = read(s); } catch { /* stays without a name */ }
    if (!g) continue;
    if (g.form) { s.form = g.form; continue; }
    const made = g.parts.map((tris) => { const x = { kind: 'curved', tris, area: tris.reduce((q, t) => q + A[t], 0) }; const y = read(x); return y && y.form && y.form.kind === 'cone' ? { ...x, form: y.form } : null; });
    if (made.some((x) => !x)) continue;
    made.forEach((x, k) => { const j = k ? surfaces.push(x) - 1 : i; surfaces[j] = x; for (const t of x.tris) of[t] = j; });
  }
  // slivers and small facets at a border that lie on a sphere or a ring
  for (let pass = 0; pass < 4; pass++) {
    let some = false;
    for (let t = 0; t < T.length; t++) {
      const i = of[t], s = surfaces[i];
      if (!s || dropped.has(i) || !(s.kind === 'flat' ? s.tris.length <= 4 : s.kind === 'round' && !s.full && !s.sides)) continue; // (or a few of its facets read as a round wall)
      for (const q of s.tris.length > 4 ? [near[t * 3], near[t * 3 + 1], near[t * 3 + 2]] : s.tris.flatMap((x) => [0, 1, 2].map((k) => near[x * 3 + k]))) {
        const o = q >= 0 ? surfaces[of[q]] : null, f = o && o.form;
        if (!f || f.kind === 'cone' || s.area > (s.kind === 'flat' ? 0.05 : 0.5) * o.area) continue;
        const off = (p) => { if (f.kind === 'sphere') return Math.abs(len(sub(p, f.c)) - f.r); const w = sub(p, f.c), h = dot(w, f.axis); return Math.abs(Math.hypot(h - f.h, len(add(w, f.axis, -h)) - f.R) - f.r); };
        if (angle(N[t], N[q]) > 25 * DEG || s.tris.some((x) => T[x].some((v) => off(V[v]) > 4 * e + 0.004 * f.r))) continue;
        for (const x of s.tris) { of[x] = of[q]; o.tris.push(x); }
        o.area += s.area; dropped.add(i); some = true;
        break;
      }
    }
    if (!some) break;
  }
  // an axis that leans by less than can be told stands along X, Y or Z
  for (const { form: f } of surfaces) {
    if (!f?.axis) continue;
    const k = [0, 1, 2].find((i) => Math.abs(f.axis[i]) > Math.cos(2 * DEG)), lean = k === undefined ? 1 : Math.sqrt(Math.max(0, 1 - f.axis[k] ** 2));
    if (k === undefined || lean < 1e-6 || (lean * (f.hi - f.lo)) / 2 > 0.03) continue;
    const mid = (f.lo + f.hi) / 2, m = add(f.c, f.axis, mid), d = [0, 1, 2].map((i) => (i === k ? 1 : 0)), g = m[k] - mid;
    if (dot(f.axis, d) < 0) continue; // (they point up)
    f.axis = d; f.c = add(m, d, -m[k]); f.lo += g; f.hi += g;
    if (f.kind === 'ring') f.h += g;
  }
  if (!dropped.size) return;
  const to = new Map(), left = [];
  surfaces.forEach((x, i) => { if (!dropped.has(i)) { to.set(i, left.length); left.push(x); } });
  surfaces.length = 0; surfaces.push(...left);
  for (let t = 0; t < T.length; t++) if (of[t] >= 0) of[t] = to.get(of[t]);
}
