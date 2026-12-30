// What the model has too much, against the template (v005.0): the piece at a point, as one
// cut — a prism through it with the template's own border where it touches the template, and
// past the model where there is nothing. It never goes into the template. No DOM.

import { add, dot } from './recognise.js';
import * as Ol from './outline.js';
import { basisFor, snapValue } from './rebuild.js';

const tidy = (v, d = 3) => +v.toFixed(d) + 0;
const CLEAR = 1, FILM = 0.1; // thinner than this: only the facets that differ

/**
 * `T`, `X`: triangles of the template and of the model, `p`: a point on the model's surface
 * that is too much, `n`: its normal there, `R`: the template's surfaces, when known (exact
 * arcs). Returns a proposal (shape prism or cube, cut) or null.
 */
export function excessAt(wasm, T, X, p, n, step = 0.1, { smooth = 0.05, R = null } = {}) {
  const junk = [], own = (o) => { junk.push(o); return o; }, { CrossSection, Manifold, Mesh } = wasm;
  try {
    const solid = (tris) => {
      const m = own(new Mesh({ numProp: 3, vertProperties: Float32Array.from(tris.flat(2)), triVerts: Uint32Array.from({ length: tris.length * 3 }, (_, i) => i) }));
      m.merge();
      const s = own(new Manifold(m));
      return s.isEmpty() ? null : s;
    };
    const q = add(p, n, -0.15);
    let best = null;
    for (const k of [2, 0, 1]) {
      const Z = [0, 1, 2].map((i) => (i === k ? 1 : 0)), B = basisFor(Z), axes = [B[0], B[1], Z];
      const seen = (tris) => solid(tris.map((t) => t.map((v) => axes.map((a) => dot(v, a)))));
      const t = seen(T), x = seen(X);
      if (!t || !x) return null;
      const at = axes.map((a) => dot(q, a)), box = x.boundingBox(), low = box.min[2], top = box.max[2];
      const more = (z) => own(own(own(own(x.slice(z)).subtract(own(t.slice(z)))).offset(-FILM / 2, 'Round')).offset(FILM / 2, 'Miter'));
      // the piece there, at the height of the point
      const dot2 = own(CrossSection.circle(0.3, 12)), here = own(dot2.translate(at[0], at[1]));
      const piece = more(at[2]).decompose().map(own).map((c) => [c, own(c.intersect(here)).area()]).sort((a, b) => b[1] - a[1])[0];
      if (!piece || !(piece[1] > 0)) continue;
      const c = piece[0], A = c.area(), has = (z) => own(c.intersect(more(z))).area() > 0.9 * A;
      // as far as it goes on alike, up and down
      const far = (s, end) => {
        const d = Math.max((top - low) / 100, 0.05);
        let a = at[2], b = a;
        for (;;) { b = a + s * d; if (s * (end - b) <= 0) { b = end + s * 1e-3; break; } if (!has(b)) break; a = b; }
        for (let i = 0; i < 14; i++) { const m = (a + b) / 2; if (has(m)) a = m; else b = m; }
        return a;
      };
      const lo = far(-1, low), hi = far(1, top);
      if (!best || A * (hi - lo) > best.vol * 1.02) best = { c, A, t, x, lo, hi, axes, vol: A * (hi - lo) };
    }
    if (!best) return null;
    const { c, A, t, x, axes } = best, Z = axes[2], near = Math.max(0.01, smooth);
    const lo0 = snapValue(best.lo, step, near), hi0 = snapValue(best.hi, step, near);
    const seenFrom = (a, b) => own(own(own(t.trimByPlane([0, 0, 1], a)).trimByPlane([0, 0, -1], -b)).project());
    // nothing past an end, of the model or of the template: go through
    const free = (z, a, b) => own(c.intersect(own(x.slice(z)))).area() < 0.1 * A && own(c.intersect(seenFrom(a, b))).area() < 0.01 * A;
    const open = [free(best.lo - 0.05, lo0 - CLEAR, lo0 - 0.02), free(best.hi + 0.05, hi0 + 0.02, hi0 + CLEAR)];
    const lo = tidy(lo0 - (open[0] ? CLEAR : 0)), hi = tidy(hi0 + (open[1] ? CLEAR : 0));
    if (!(hi - lo > 0.02)) return null;
    const keep = seenFrom(lo + 0.03, hi - 0.03);
    const area = (l) => l.reduce((q, v, i) => { const u = l[(i + 1) % l.length]; return q + v[0] * u[1] - v[1] * u[0]; }, 0) / 2;
    const seeds = c.toPolygons().flatMap((l) => l.map((v) => [v[0], v[1]])), grid = Math.max(step, 0.1);
    const side = (j, s) => tidy((s < 0 ? Math.floor(Math.min(...seeds.map((v) => v[j])) / grid + 1e-6) : Math.ceil(Math.max(...seeds.map((v) => v[j])) / grid - 1e-6)) * grid + s * CLEAR);
    // a side with the template along it stays there
    const box = [0, 1].map((j) => [Math.min(...seeds.map((v) => v[j])), Math.max(...seeds.map((v) => v[j]))]);
    const edge = (j, s) => {
      const at = box[j][s < 0 ? 0 : 1], strip = [[], []];
      strip[j] = s < 0 ? [at - CLEAR, at - 0.02] : [at + 0.02, at + CLEAR]; strip[1 - j] = box[1 - j];
      const [[a, b], [q, r]] = strip, cs = own(new CrossSection([[[a, q], [b, q], [b, r], [a, r]]], 'NonZero'));
      return own(cs.intersect(keep)).area() > 0.5 * cs.area() ? snapValue(at, step, near) : side(j, s);
    };
    const [x0, x1, y0, y1] = [edge(0, -1), edge(0, 1), edge(1, -1), edge(1, 1)];
    const tight = (cs) => own(own(cs.offset(-FILM / 4, 'Miter')).offset(FILM / 4, 'Miter'));
    const arcs = (R ? R.surfaces : []).filter((q) => q.kind === 'round' && !q.sides && Math.abs(dot(q.axis, Z)) > 0.9995).map((q) => ({ c: [dot(q.c, axes[0]), dot(q.c, axes[1])], r: q.r }));
    // where there is no template the border can be anything: the simplest that does
    const read = (around) => {
      const got = tight(own(around.subtract(keep))).decompose().map(own).map((q) => [q, own(q.intersect(c)).area()]).sort((u, v) => v[1] - u[1])[0];
      if (!got || got[1] < 0.9 * A) return null;
      const loops = got[0].toPolygons().map((l) => l.map((v) => [v[0], v[1]])).sort((u, v) => Math.abs(area(v)) - Math.abs(area(u)));
      const all = loops.filter((l, i) => !i || Math.abs(area(l)) > 0.05).map((l) => {
        const fit = Ol.traced(l, step, smooth, arcs);
        if (fit) { // neat numbers, unless they go into the template
          const into = own(own(new CrossSection([Ol.bakeAll(fit)], 'NonZero')).intersect(keep));
          if (area(l) < 0 || own(into.offset(-0.04, 'Miter')).area() < 1e-4) return fit;
        }
        return Ol.thinned(l, 0.01).map((v) => v.map((u) => tidy(u)));
      });
      return { all, n: all.reduce((q, l) => q + l.length, 0) };
    };
    const rect = own(new CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], 'NonZero'));
    const ways = [read(rect), read(own(own(c.hull()).offset(CLEAR, 'Miter', 2))), read(own(c.offset(CLEAR, 'Miter', 2)))].map((q, i) => q && { ...q, n: q.n + (i ? 3 : 0) }).filter(Boolean).sort((u, v) => u.n - v.n); // (straight sides first)
    if (!ways.length) return null;
    const points = ways[0].all;
    const flat = Ol.bakeAll(points[0]), zero = [0, 1].map((j) => tidy(Math.min(...flat.map((v) => v[j])))), size = [0, 1].map((j) => tidy(Math.max(...flat.map((v) => v[j])) - zero[j]));
    const notes = ['cuts only what is outside the STL'];
    if (open[0] || open[1]) notes.push(`${CLEAR} mm longer ${open[0] && open[1] ? 'at each end' : 'at the open end'}, for a clean cut`);
    if (points.length === 1 && points[0].length === 4 && points[0].every((v) => !v[2]) && Math.abs(area(points[0]) - size[0] * size[1]) < 1e-6) {
      const L = [0, 0, 0], H = [0, 0, 0];
      const put = (i, a, b) => { const k = [0, 1, 2].find((q) => Math.abs(axes[i][q]) > 0.5), s = axes[i][k]; L[k] = tidy(Math.min(a * s, b * s)); H[k] = tidy(Math.max(a * s, b * s)); };
      put(0, zero[0], zero[0] + size[0]); put(1, zero[1], zero[1] + size[1]); put(2, lo, hi);
      return { shape: 'cube', cut: true, name: 'Cut excess', along: [0, 1, 2].find((q) => Z[q] > 0.5), ax: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], lo: L, hi: H, rounding: null, notes, numbers: 'XYZ'.split('').map((t2, k) => ({ label: t2, measured: H[k] - L[k], value: tidy(H[k] - L[k]) })) };
    }
    return {
      shape: 'prism', cut: true, name: 'Cut excess', X: basisFor(Z), zero, lo, hi, h: tidy(hi - lo), level: tidy((lo + hi) / 2),
      points: Ol.fromCorner(points[0], zero), holes: points.slice(1).map((l) => Ol.fromCorner(l, zero)), holesFound: 0, elements: [], notes,
      numbers: [{ label: 'Width', measured: size[0], value: size[0] }, { label: 'Depth', measured: size[1], value: size[1] }, { label: 'Deep', measured: best.hi - best.lo, value: tidy(hi0 - lo0) }, { label: 'Points', measured: points[0].length, value: points[0].length }],
    };
  } finally {
    for (const o of junk) { try { o.delete?.(); } catch { /* freed */ } }
  }
}
