// Shell (v003.0): a profile becomes a wall of thickness t — for a traced silhouette, a
// hollow object. Uses Manifold's CrossSection (passed in: the WASM module), no DOM.
//
// A revolved profile is the half (x ≥ 0) of a symmetric outline: it is mirrored to the
// whole one, the inside is the whole outline offset inwards by t, and the wall (outline
// minus inside) is cut again at x = 0. An open top (bottom) is made by extending the
// outline upwards (downwards) above its top (below its bottom) edge before offsetting, so
// that the inside comes out through it, leaving a rim of thickness t.

import { simplifyClosed } from './polygon2d.js';

const BIG = 1e4;

/**
 * pts: [[x, y], …] (numbers, a closed outline). opts: { t, bottom (≥ t, the thickness of
 * a closed bottom; default t), openTop, openBottom, revolved }.
 * Returns { points: [[x, y], …] (3 decimals), warnings: [text] }; throws Error.
 */
export function shellProfile(wasm, pts, opts) {
  const { CrossSection } = wasm;
  const t = Number(opts.t);
  if (!(t > 0)) throw new Error('the wall thickness must be greater than 0');
  const bottom = opts.bottom == null || opts.bottom === '' ? t : Number(opts.bottom);
  if (!(bottom >= t)) throw new Error('the bottom cannot be thinner than the wall');
  const warnings = [];
  const keep = [];
  const own = (cs) => { keep.push(cs); return cs; };
  try {
    let full = own(new CrossSection([pts.map(([x, y]) => [x, y])], 'NonZero'));
    if (opts.revolved) {
      if (pts.some(([x]) => x < -1e-9)) throw new Error('a revolved profile lies at x ≥ 0');
      full = own(full.add(own(new CrossSection([pts.map(([x, y]) => [-x, y])], 'NonZero'))));
    }
    if (full.area() < 1e-9) throw new Error('the outline has no area');
    const all = full.toPolygons().flat();
    const ys = all.map((p) => p[1]);
    const ymin = Math.min(...ys), ymax = Math.max(...ys);
    const H = ymax - ymin;
    const eps = Math.max(H * 1e-4, 1e-6);
    // the edges on the top (bottom) line: their x range is the opening
    const span = (y0) => {
      const xs = all.filter((p) => Math.abs(p[1] - y0) <= eps).map((p) => p[0]);
      return xs.length >= 2 ? [Math.min(...xs), Math.max(...xs)] : null;
    };
    const rect = (x0, y0, x1, y1) => own(new CrossSection([[[x0, y0], [x1, y0], [x1, y1], [x0, y1]]], 'NonZero'));
    let ext = full;
    if (opts.openTop) {
      const s = span(ymax);
      if (!s || s[1] - s[0] <= 2 * t) warnings.push('the top is too narrow (or not flat) for an opening: it stays closed');
      else ext = own(ext.add(rect(s[0], ymax - eps, s[1], ymax + BIG)));
    }
    if (opts.openBottom) {
      const s = span(ymin);
      if (!s || s[1] - s[0] <= 2 * t) warnings.push('the bottom is too narrow (or not flat) for an opening: it stays closed');
      else ext = own(ext.add(rect(s[0], ymin - BIG, s[1], ymin + eps)));
    }
    let inside = own(ext.offset(-t, 'Miter', 2, 32));
    if (inside.area() < 1e-9) throw new Error(`the wall (${t}) is thicker than the object is wide: nothing is left inside`);
    if (!opts.openBottom && bottom > t) inside = own(inside.intersect(rect(-BIG, ymin + bottom, BIG, BIG)));
    let wall = own(full.subtract(inside));
    if (opts.revolved) wall = own(wall.intersect(rect(0, -BIG, BIG, BIG)));
    const rings = wall.toPolygons();
    if (!rings.length) throw new Error('nothing is left of the outline');
    const area = (r) => { let a = 0; for (let i = 0; i < r.length; i++) { const p = r[i], q = r[(i + 1) % r.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
    const sorted = rings.map((r) => ({ r, a: area(r) })).sort((p, q) => Math.abs(q.a) - Math.abs(p.a));
    const main = sorted[0];
    // a hole (opposite turning) inside the wall: a ring, which one outline cannot hold (a
    // revolved one is cut at the axis, so it is a C: a sealed hollow once revolved)
    if (sorted.slice(1).some((x) => Math.sign(x.a) !== Math.sign(main.a) && Math.abs(x.a) > 1e-6)) {
      throw new Error('the wall would be a closed ring: open the top or the bottom (a prism outline has no hole)');
    }
    if (sorted.length > 1 && Math.abs(sorted[1].a) > Math.abs(main.a) * 0.001) warnings.push(`the wall falls into ${sorted.length} pieces: only the largest is kept`);
    const r3 = (v) => { const x = Math.round(v * 1000) / 1000; return Object.is(x, -0) ? 0 : x; };
    let out = main.r.map(([x, y]) => [r3(opts.revolved && Math.abs(x) < 1e-6 ? 0 : x), r3(y)]);
    if (main.a < 0) out = out.reverse();
    // no two points at the same place after rounding, and none that a straight line would do
    // (a baked curve gives many; within 0.01 mm they go)
    out = out.filter((p, i) => { const q = out[(i + 1) % out.length]; return p[0] !== q[0] || p[1] !== q[1]; });
    if (out.length > 8) out = simplifyClosed(out, 0.01).map((i) => out[i]);
    return { points: out, warnings };
  } finally {
    for (const cs of keep) { try { cs.delete(); } catch { /* already gone */ } }
  }
}
